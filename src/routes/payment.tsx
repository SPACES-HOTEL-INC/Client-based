import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Browser } from "@capacitor/browser";
import { Capacitor } from "@capacitor/core";
import { CreditCard, Loader2, ShieldCheck, Wallet as WalletIcon, X } from "lucide-react";
import { toast } from "sonner";
import {
  cancelBookingReservation,
  fetchPayment,
  fetchMyBookings,
  getWalletBalance,
  initiatePayment,
  payWithWallet,
  verifyPayment as verifyPaymentWithGateway,
  type PaymentInitiationResponse,
  type PaymentMethod,
  type WalletBalance,
} from "@/lib/api";
import { Button } from "@/components/ui/button";
import {
  formatMoney,
  nightsBetween,
  useSpaceaeon,
  type Booking,
  type PaymentDraft,
} from "@/lib/spaces-store";

export const Route = createFileRoute("/payment")({
  validateSearch: (search: Record<string, unknown>) => ({
    reference: typeof search["reference"] === "string" ? search["reference"] : "",
    booking_id: typeof search["booking_id"] === "string" ? search["booking_id"] : "",
    status: typeof search["status"] === "string" ? search["status"] : "",
    tx_ref: typeof search["tx_ref"] === "string" ? search["tx_ref"] : "",
    transaction_id: typeof search["transaction_id"] === "string" ? search["transaction_id"] : "",
    ...(typeof search["native_callback"] === "string"
      ? { native_callback: search["native_callback"] }
      : {}),
  }),
  head: () => ({
    meta: [{ title: "Complete payment — Spaceaeon" }, { name: "robots", content: "noindex" }],
  }),
  component: PaymentPage,
});

function findValue(value: unknown, keys: Set<string>): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;

  for (const [key, candidate] of Object.entries(value as Record<string, unknown>)) {
    const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (
      keys.has(normalizedKey) &&
      (typeof candidate === "string" || typeof candidate === "number")
    ) {
      return String(candidate);
    }
  }

  for (const nested of Object.values(value as Record<string, unknown>)) {
    const found = findValue(nested, keys);
    if (found) return found;
  }

  return null;
}

function findCheckoutUrl(value: unknown): string | null {
  const candidate = findValue(
    value,
    new Set(["url", "link", "checkouturl", "authorizationurl", "paymenturl", "redirecturl"]),
  );
  if (!candidate) return null;

  try {
    const url = new URL(candidate);
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

function formatShortDate(value: string) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(`${value.slice(0, 10)}T00:00:00`));
}

function getString(record: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function getRecord(record: Record<string, unknown>, key: string) {
  const value = record[key];
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function normalizeCheckInCode(value: string) {
  return value.replace(/^SPC\s*[-–]\s*/i, "SPC-");
}

async function fetchVerifiedBooking(bookingId: string) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const booking = (await fetchMyBookings()).find(
      (candidate) => getString(candidate, "id", "booking_id") === bookingId,
    );
    if (!booking) {
      throw new Error("Payment was received, but the booking is missing from your account.");
    }

    const status = getString(booking, "status").toLowerCase();
    const checkInCode = normalizeCheckInCode(getString(booking, "spc_code", "check_in_code"));
    if (["active", "confirmed", "checked_in", "completed"].includes(status) && checkInCode) {
      return { booking, status, checkInCode };
    }

    if (attempt < 3) await new Promise((resolve) => window.setTimeout(resolve, 1500));
  }

  throw new Error(
    "Payment is verified, but your booking confirmation is still processing. Please verify again shortly.",
  );
}

function persistDraft(draft: PaymentDraft) {
  sessionStorage.setItem(`Spaceaeon.payment.${draft.reference}`, JSON.stringify(draft));
}

async function openCheckout(checkoutUrl: string, draft: PaymentDraft) {
  if (!Capacitor.isNativePlatform()) {
    window.location.assign(checkoutUrl);
    return;
  }

  sessionStorage.setItem("Spaceaeon.payment.active", draft.reference);
  await Browser.open({ url: checkoutUrl });
}

function getNativePaymentRedirectUrl(draft: PaymentDraft) {
  const params = new URLSearchParams({ reference: draft.reference });
  if (draft.bookingId) params.set("booking_id", draft.bookingId);
  return `spaceaeon://payment?${params.toString()}`;
}

function clearPaymentAttempt(draft: PaymentDraft): PaymentDraft {
  const next = { ...draft };
  delete next.paymentId;
  delete next.paymentReference;
  delete next.paymentStatus;
  delete next.paymentMethod;
  next.gatewayResponse = null;
  return next;
}

function isSuccessfulStatus(status: string) {
  return ["success", "successful", "paid", "completed"].includes(status.toLowerCase());
}

function isFailedStatus(status: string) {
  return [
    "failed",
    "failure",
    "cancelled",
    "canceled",
    "cancel",
    "rejected",
    "expired",
    "refunded",
  ].includes(status.toLowerCase());
}

function isAlreadyCancelledError(error: unknown) {
  if (!error || typeof error !== "object" || !("response" in error)) return false;
  const response = error.response;
  if (!response || typeof response !== "object" || !("status" in response)) return false;
  if (response.status === 404) return true;
  if (response.status !== 409 || !("data" in response)) return false;

  const data = response.data;
  if (!data || typeof data !== "object") return false;
  const message =
    "detail" in data && typeof data.detail === "string"
      ? data.detail
      : "message" in data && typeof data.message === "string"
        ? data.message
        : "";
  return /already\s+(been\s+)?cancel(l)?ed/i.test(message);
}

function readDraft(reference: string, txRef: string | null) {
  if (reference) {
    const raw = sessionStorage.getItem(`Spaceaeon.payment.${reference}`);
    if (raw) return JSON.parse(raw) as PaymentDraft;
  }

  const activeReference = sessionStorage.getItem("Spaceaeon.payment.active");
  const callbackReference = txRef || reference;
  const possibleKeys = Object.keys(sessionStorage).filter((key) =>
    key.startsWith("Spaceaeon.payment."),
  );
  if (callbackReference) {
    for (const key of possibleKeys) {
      if (key === "Spaceaeon.payment.active") continue;
      const raw = sessionStorage.getItem(key);
      if (!raw) continue;
      const candidate = JSON.parse(raw) as PaymentDraft;
      if (
        candidate.paymentReference === callbackReference ||
        candidate.reference === callbackReference
      ) {
        return candidate;
      }
    }
  }

  for (const key of possibleKeys) {
    if (key === "Spaceaeon.payment.active") continue;
    const raw = sessionStorage.getItem(key);
    if (!raw) continue;
    const candidate = JSON.parse(raw) as PaymentDraft;
    if (candidate.reference === activeReference) {
      return candidate;
    }
  }
  return null;
}

function PaymentPage() {
  const { reference, booking_id: bookingId, native_callback: nativeCallback } = Route.useSearch();
  const navigate = useNavigate();
  const { addBooking, updateBookingStatus, bookings, refreshWallet } = useSpaceaeon();
  const [draft, setDraft] = useState<PaymentDraft | null>(null);
  const [loadingDraft, setLoadingDraft] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [walletBalance, setWalletBalance] = useState<WalletBalance | null>(null);
  const [walletBalanceLoading, setWalletBalanceLoading] = useState(true);
  const [walletBalanceError, setWalletBalanceError] = useState("");
  const autoVerifyStarted = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const loadDraft = async () => {
      try {
        const callback = new URLSearchParams(window.location.search);
        const storedDraft =
          bookingId && !reference ? null : readDraft(reference, callback.get("tx_ref"));
        if (storedDraft) {
          if (!storedDraft.bookingId) {
            throw new Error("The saved payment details are invalid.");
          }
          if (!cancelled) setDraft(storedDraft);
          return;
        }

        if (!bookingId) {
          setError("This payment session has expired. Return to the property page to start again.");
          return;
        }

        const guestBooking = (await fetchMyBookings()).find(
          (booking) => getString(booking, "id", "booking_id") === bookingId,
        );
        if (!guestBooking) {
          throw new Error("This booking was not found in your guest bookings.");
        }
        const status = getString(guestBooking, "status").toLowerCase();
        if (!["pending", "awaiting_payment"].includes(status)) {
          throw new Error("Only an unpaid pending booking can resume checkout.");
        }

        const existing = bookings.find((booking) => booking.backendId === bookingId);
        const property = getRecord(guestBooking, "property") ?? {};
        const room = getRecord(guestBooking, "room") ?? {};
        const amount = Number(guestBooking["total_price"]);
        if (!Number.isFinite(amount) || amount <= 0) {
          throw new Error("The pending booking has an invalid payment amount.");
        }
        const resumeReference = existing?.paymentDraftRef || existing?.ref || `RESUME-${bookingId}`;
        const propertyId =
          getString(guestBooking, "property_id") ||
          getString(property, "id") ||
          existing?.propertyId;
        const roomId = getString(guestBooking, "room_id") || getString(room, "id") || undefined;
        const resumedDraft: PaymentDraft = {
          reference: resumeReference,
          ...(propertyId ? { propertyId } : {}),
          propertyTitle:
            getString(guestBooking, "property_title", "hotel_name", "space_name") ||
            getString(property, "title", "name", "hotel_name") ||
            existing?.propertyTitle ||
            "Accommodation",
          image:
            getString(guestBooking, "image_url", "property_image") ||
            getString(property, "image_url", "image") ||
            existing?.image ||
            "",
          ...(roomId ? { roomId } : {}),
          roomName:
            getString(guestBooking, "room_name") ||
            getString(room, "title", "name") ||
            existing?.roomName ||
            "Room",
          checkIn: getString(guestBooking, "check_in_date", "check_in") || existing?.checkIn || "",
          checkOut:
            getString(guestBooking, "check_out_date", "check_out") || existing?.checkOut || "",
          numNights: Number(guestBooking["num_nights"] ?? existing?.numNights) || 1,
          guests: Number(guestBooking["num_guests"] ?? existing?.guests) || 1,
          total: amount,
          subtotal: existing?.subtotal ?? amount,
          serviceFee: existing?.serviceFee ?? 0,
          cautionFee: existing?.cautionFee ?? 0,
          customerName: "",
          customerEmail: "",
          bookingId,
        };
        persistDraft(resumedDraft);
        if (!cancelled) setDraft(resumedDraft);
      } catch (loadError) {
        console.error("Could not load payment session:", loadError);
        if (!cancelled) {
          setError(
            loadError instanceof Error ? loadError.message : "Could not load payment details.",
          );
        }
      } finally {
        if (!cancelled) setLoadingDraft(false);
      }
    };

    void loadDraft();
    return () => {
      cancelled = true;
    };
  }, [bookingId, bookings, reference]);

  const checkoutBookingId = draft?.bookingId;
  const hasPaymentDraft = Boolean(draft);

  useEffect(() => {
    if (!hasPaymentDraft) return;
    if (!checkoutBookingId) {
      setWalletBalanceLoading(false);
      setWalletBalanceError("Wallet payment is unavailable for this booking.");
      return;
    }

    let active = true;
    setWalletBalanceLoading(true);
    setWalletBalanceError("");

    void getWalletBalance()
      .then((balance) => {
        if (active) setWalletBalance(balance);
      })
      .catch((balanceError) => {
        console.error("Could not load wallet balance for checkout:", balanceError);
        if (active) {
          setWalletBalance(null);
          setWalletBalanceError("Wallet balance is unavailable right now.");
        }
      })
      .finally(() => {
        if (active) setWalletBalanceLoading(false);
      });

    return () => {
      active = false;
    };
  }, [checkoutBookingId, hasPaymentDraft]);

  const finishPayment = useCallback(
    async (paymentDraft: PaymentDraft, payment: PaymentInitiationResponse) => {
      if (!isSuccessfulStatus(payment.status) || !paymentDraft.bookingId) return false;
      const confirmed = await fetchVerifiedBooking(paymentDraft.bookingId);
      const bookingRecord = confirmed.booking;
      const property = getRecord(bookingRecord, "property") ?? {};
      const room = getRecord(bookingRecord, "room") ?? {};

      addBooking({
        backendId: paymentDraft.bookingId,
        receiptCode: confirmed.checkInCode,
        checkInCode: confirmed.checkInCode,
        ref: paymentDraft.reference,
        propertyId:
          getString(bookingRecord, "property_id") ||
          getString(property, "id") ||
          paymentDraft.propertyId ||
          "",
        propertyTitle:
          getString(bookingRecord, "property_title", "hotel_name", "space_name") ||
          getString(property, "title", "name", "hotel_name") ||
          paymentDraft.propertyTitle,
        image:
          getString(bookingRecord, "image_url", "property_image") ||
          getString(property, "image_url", "image") ||
          paymentDraft.image,
        roomName:
          getString(bookingRecord, "room_name") ||
          getString(room, "title", "name") ||
          paymentDraft.roomName,
        checkIn: getString(bookingRecord, "check_in_date", "check_in") || paymentDraft.checkIn,
        checkOut: getString(bookingRecord, "check_out_date", "check_out") || paymentDraft.checkOut,
        numNights:
          Number(bookingRecord["num_nights"] ?? paymentDraft.numNights) || paymentDraft.numNights,
        guests: Number(bookingRecord["num_guests"] ?? paymentDraft.guests) || paymentDraft.guests,
        total: Number(bookingRecord["total_price"] ?? payment.amount ?? paymentDraft.total),
        subtotal: paymentDraft.subtotal,
        serviceFee: paymentDraft.serviceFee,
        cautionFee: paymentDraft.cautionFee,
        status: confirmed.status as Booking["status"],
        paymentStatus: payment.status,
        method: paymentDraft.paymentMethod === "card" ? "Card" : "Bank transfer",
      });
      sessionStorage.removeItem(`Spaceaeon.payment.${paymentDraft.reference}`);
      sessionStorage.removeItem("Spaceaeon.payment.active");
      toast.success("Payment confirmed. Your booking receipt is ready in My Bookings.");
      try {
        await refreshWallet();
      } catch (walletError) {
        console.error("Could not refresh wallet after payment:", walletError);
        toast.error("Payment confirmed, but wallet balance could not be refreshed.");
      }
      await navigate({ to: "/bookings", replace: true });
      return true;
    },
    [addBooking, navigate, refreshWallet],
  );

  const verifyPayment = useCallback(
    async (automatic = false) => {
      if (!draft?.paymentId || busy) return;
      setBusy(true);
      setError("");

      try {
        let payment: PaymentInitiationResponse | null = null;
        const callback = new URLSearchParams(window.location.search);
        const transactionId = callback.get("transaction_id");
        const callbackTxRef = callback.get("tx_ref");
        if (callbackTxRef && draft.paymentReference && callbackTxRef !== draft.paymentReference) {
          throw new Error("The returned payment reference does not match this booking.");
        }

        const attempts = automatic ? 4 : 1;
        for (let attempt = 0; attempt < attempts; attempt++) {
          payment = await verifyPaymentWithGateway(draft.paymentId, transactionId);
          const updatedDraft = { ...draft, paymentStatus: payment.status };
          persistDraft(updatedDraft);
          setDraft(updatedDraft);
          if (
            !["pending", "processing"].includes(payment.status.toLowerCase()) ||
            attempt === attempts - 1
          )
            break;
          await new Promise((resolve) => window.setTimeout(resolve, 1500));
        }

        if (payment && isSuccessfulStatus(payment.status)) {
          await finishPayment(draft, payment);
        } else if (payment && isFailedStatus(payment.status)) {
          setError("Flutterwave did not confirm this payment. You can try again or cancel.");
        } else {
          toast.message("Payment is not confirmed yet. Please check again shortly.");
        }
      } catch (verificationError) {
        console.error("Payment verification failed:", verificationError);
        setError("We could not verify the payment right now. Please try again.");
      } finally {
        setBusy(false);
      }
    },
    [busy, draft, finishPayment],
  );

  const retryWalletBalance = async () => {
    setWalletBalanceLoading(true);
    setWalletBalanceError("");
    try {
      setWalletBalance(await getWalletBalance());
    } catch (balanceError) {
      console.error("Could not reload wallet balance:", balanceError);
      setWalletBalance(null);
      setWalletBalanceError("Wallet balance is unavailable right now.");
    } finally {
      setWalletBalanceLoading(false);
    }
  };

  useEffect(() => {
    if (!draft?.paymentId || autoVerifyStarted.current) return;
    const callback = new URLSearchParams(window.location.search);
    const returnedFromGateway =
      nativeCallback === "true" ||
      callback.has("status") ||
      callback.has("transaction_id") ||
      callback.has("tx_ref");
    if (!returnedFromGateway) return;

    autoVerifyStarted.current = true;
    void verifyPayment(true);
  }, [draft, nativeCallback, verifyPayment]);

  const beginPayment = async (method: PaymentMethod) => {
    if (!draft || busy) return;
    setBusy(true);
    setError("");

    try {
      let activeDraft = draft;

      if (activeDraft.paymentId && activeDraft.paymentMethod === method) {
        const currentPayment = await fetchPayment(activeDraft.paymentId);
        if (isSuccessfulStatus(currentPayment.status)) {
          await finishPayment(activeDraft, currentPayment);
          return;
        }
        if (isFailedStatus(currentPayment.status)) {
          activeDraft = clearPaymentAttempt(activeDraft);
          persistDraft(activeDraft);
          setDraft(activeDraft);
        } else if (method === "card") {
          const checkoutUrl = findCheckoutUrl(activeDraft.gatewayResponse);
          if (checkoutUrl) {
            await openCheckout(checkoutUrl, activeDraft);
            return;
          }
          setError(
            "Flutterwave did not provide a card checkout link. Verify the payment or cancel.",
          );
          return;
        } else {
          setError("This transfer is still awaiting payment. Verify its status before retrying.");
          return;
        }
      } else if (activeDraft.paymentId) {
        if (activeDraft.paymentMethod !== method) {
          setError(
            "A payment is already in progress. Verify it or cancel before choosing another method.",
          );
          return;
        }
        return;
      }

      const bookingId = activeDraft.bookingId;
      if (!bookingId) {
        throw new Error("The reservation could not be created. Please try again.");
      }

      const payment = await initiatePayment({
        booking_id: bookingId,
        amount: activeDraft.total,
        currency: "NGN",
        payment_method: method,
        ...(Capacitor.isNativePlatform()
          ? { redirect_url: getNativePaymentRedirectUrl(activeDraft) }
          : {}),
      });
      if (isFailedStatus(payment.status)) {
        throw new Error("Flutterwave could not start this payment. Please try again.");
      }

      activeDraft = {
        ...activeDraft,
        paymentId: payment.id,
        paymentReference: payment.transaction_ref || activeDraft.reference,
        paymentStatus: payment.status,
        paymentMethod: method,
        gatewayResponse: payment.gateway_response,
      };
      persistDraft(activeDraft);
      setDraft(activeDraft);

      if (isSuccessfulStatus(payment.status)) {
        await finishPayment(activeDraft, payment);
        return;
      }

      if (method === "card") {
        const checkoutUrl = findCheckoutUrl(payment.gateway_response);
        if (checkoutUrl) {
          await openCheckout(checkoutUrl, activeDraft);
          return;
        }
        setError(
          "Flutterwave started the payment but did not provide a card checkout link. Verify the payment or cancel.",
        );
      }
    } catch (paymentError) {
      console.error("Could not start payment:", paymentError);
      setError(
        paymentError instanceof Error
          ? paymentError.message
          : "Could not start payment. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  const beginWalletPayment = async () => {
    if (
      !draft?.bookingId ||
      !walletBalance ||
      walletBalance.balance < draft.total ||
      busy ||
      draft.paymentId
    ) {
      return;
    }

    setBusy(true);
    setError("");
    try {
      const transaction = await payWithWallet({ booking_id: draft.bookingId });
      if (transaction.status.toLowerCase() === "failed") {
        throw new Error(transaction.description || "Wallet payment could not be completed.");
      }

      const confirmed = await fetchVerifiedBooking(draft.bookingId);
      const bookingRecord = confirmed.booking;
      const property = getRecord(bookingRecord, "property") ?? {};
      const room = getRecord(bookingRecord, "room") ?? {};
      addBooking({
        backendId: draft.bookingId,
        receiptCode: confirmed.checkInCode,
        checkInCode: confirmed.checkInCode,
        ref: draft.reference,
        propertyId:
          getString(bookingRecord, "property_id") ||
          getString(property, "id") ||
          draft.propertyId ||
          "",
        propertyTitle:
          getString(bookingRecord, "property_title", "hotel_name", "space_name") ||
          getString(property, "title", "name", "hotel_name") ||
          draft.propertyTitle,
        image:
          getString(bookingRecord, "image_url", "property_image") ||
          getString(property, "image_url", "image") ||
          draft.image,
        roomName:
          getString(bookingRecord, "room_name") ||
          getString(room, "title", "name") ||
          draft.roomName,
        checkIn: getString(bookingRecord, "check_in_date", "check_in") || draft.checkIn,
        checkOut: getString(bookingRecord, "check_out_date", "check_out") || draft.checkOut,
        numNights: Number(bookingRecord["num_nights"] ?? draft.numNights) || draft.numNights,
        guests: Number(bookingRecord["num_guests"] ?? draft.guests) || draft.guests,
        total: Number(bookingRecord["total_price"] ?? draft.total),
        subtotal: draft.subtotal,
        serviceFee: draft.serviceFee,
        cautionFee: draft.cautionFee,
        status: confirmed.status as Booking["status"],
        paymentStatus: transaction.status,
        method: "Wallet",
      });
      sessionStorage.removeItem(`Spaceaeon.payment.${draft.reference}`);
      sessionStorage.removeItem("Spaceaeon.payment.active");
      toast.success("Booking paid with your wallet. Your receipt is ready in My Bookings.");
      try {
        await refreshWallet();
      } catch (walletError) {
        console.error("Could not refresh wallet after payment:", walletError);
        toast.error("Payment confirmed, but wallet balance could not be refreshed.");
      }
      await navigate({ to: "/bookings", replace: true });
    } catch (walletPaymentError) {
      console.error("Could not pay with wallet:", walletPaymentError);
      setError(
        walletPaymentError instanceof Error
          ? walletPaymentError.message
          : "Could not pay with your wallet. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  const cancelPayment = async () => {
    if (busy) return;
    setBusy(true);
    setError("");

    try {
      if (draft?.bookingId) {
        try {
          await cancelBookingReservation(draft.bookingId);
        } catch (deleteError) {
          if (!isAlreadyCancelledError(deleteError)) throw deleteError;
        }
      }
      if (draft) {
        updateBookingStatus(draft.reference, "cancelled");
        sessionStorage.removeItem(`Spaceaeon.payment.${draft.reference}`);
      }
      sessionStorage.removeItem("Spaceaeon.payment.active");
      if (draft?.propertyId) {
        await navigate({
          to: "/property/$id",
          params: { id: draft.propertyId },
          replace: true,
        });
      } else {
        await navigate({ to: "/", replace: true });
      }
    } catch (cancelError) {
      console.error("Could not cancel unpaid reservation:", cancelError);
      setError(
        "We could not cancel this reservation. Please retry cancellation before leaving checkout.",
      );
    } finally {
      setBusy(false);
    }
  };

  if (loadingDraft) {
    return (
      <main className="grid min-h-screen place-items-center bg-white text-slate-950">
        <Loader2 className="size-7 animate-spin text-blue-700" />
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-white text-slate-950">
      <header className="border-b border-slate-200">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-5 py-5 md:px-8">
          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="rounded-full text-slate-600 hover:bg-slate-100"
              aria-label="Cancel payment and return to property"
              disabled={busy}
              onClick={() => void cancelPayment()}
            >
              <X className="size-5" />
            </Button>
            <div>
              <h1 className="font-display text-lg font-bold">Complete Payment</h1>
              <p className="text-xs text-slate-500">Secure checkout</p>
            </div>
          </div>
          <div className="hidden items-center gap-2 text-sm text-slate-500 sm:flex">
            <ShieldCheck className="size-4 text-emerald-600" />
            Secure payment
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-5xl gap-8 px-5 py-8 md:grid-cols-[minmax(0,1fr)_360px] md:px-8 md:py-12">
        <section className="space-y-6">
          <div>
            <p className="text-sm font-semibold text-blue-700">Payment options</p>
            <h2 className="mt-1 font-display text-2xl font-bold">Choose how to pay</h2>
            <p className="mt-2 text-sm text-slate-600">
              Card payments are confirmed by Flutterwave. Wallet payments are processed directly.
            </p>
          </div>

          <button
            type="button"
            className={`w-full rounded-2xl border p-5 text-left transition hover:border-blue-500 hover:bg-blue-50/40 ${
              draft?.paymentMethod === "card" ? "border-blue-600 bg-blue-50/50" : "border-slate-200"
            }`}
            disabled={busy || Boolean(draft?.paymentId && draft.paymentMethod !== "card")}
            onClick={() => void beginPayment("card")}
          >
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <span className="grid size-11 place-items-center rounded-xl bg-blue-100 text-blue-700">
                  <CreditCard className="size-5" />
                </span>
                <span>
                  <span className="block font-semibold">
                    {draft?.paymentMethod === "card"
                      ? "Continue to Card Payment"
                      : "Debit / Credit Card"}
                  </span>
                  <span className="mt-1 block text-sm text-slate-500">
                    Pay securely with your card
                  </span>
                </span>
              </div>
              {busy && !draft?.paymentId && (
                <Loader2 className="size-5 animate-spin text-blue-700" />
              )}
            </div>
            <div
              className="mt-4 flex items-center gap-2 pl-14"
              aria-label="Accepted cards: Visa, Mastercard, and Verve"
            >
              <span className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-black italic tracking-wide text-blue-800">
                VISA
              </span>
              <span className="flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-slate-700">
                <span className="flex -space-x-1" aria-hidden="true">
                  <span className="size-3 rounded-full bg-red-500/90" />
                  <span className="size-3 rounded-full bg-amber-400/90" />
                </span>
                Mastercard
              </span>
              <span className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-bold tracking-wide text-slate-700">
                Verve
              </span>
            </div>
          </button>

          <section className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-5">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-emerald-100 text-emerald-800">
                  <WalletIcon className="size-5" />
                </span>
                <div>
                  <h3 className="font-semibold text-slate-950">Pay with Wallet</h3>
                  <p className="mt-1 text-sm text-slate-600">
                    Use your SPACES wallet balance to pay for this booking.
                  </p>
                  <p className="mt-2 text-sm font-medium text-slate-800">
                    {walletBalanceLoading
                      ? "Checking available balance…"
                      : walletBalance
                        ? `Available balance: ${new Intl.NumberFormat("en-NG", {
                            style: "currency",
                            currency: walletBalance.currency,
                          }).format(walletBalance.balance)}`
                        : "Available balance unavailable"}
                  </p>
                </div>
              </div>

              {walletBalanceLoading ? (
                <Loader2 className="ml-14 size-5 animate-spin text-emerald-800 sm:ml-0" />
              ) : walletBalanceError ? (
                <Button
                  type="button"
                  variant="outline"
                  className="ml-14 rounded-xl border-emerald-300 bg-white sm:ml-0"
                  disabled={busy}
                  onClick={() => void retryWalletBalance()}
                >
                  Retry balance
                </Button>
              ) : walletBalance && draft && walletBalance.balance < draft.total ? (
                <div className="ml-14 flex flex-wrap items-center gap-3 sm:ml-0 sm:justify-end">
                  <Button
                    type="button"
                    className="rounded-xl bg-emerald-800 text-white opacity-60"
                    disabled
                  >
                    <WalletIcon className="size-4" />
                    Pay with Wallet
                  </Button>
                  <div className="flex flex-col items-start gap-1">
                    <span className="text-sm font-semibold text-amber-800">
                      Insufficient balance
                    </span>
                    <Link
                      to="/wallet"
                      className="text-sm font-semibold text-emerald-800 underline underline-offset-4 hover:text-emerald-950"
                    >
                      Fund Wallet
                    </Link>
                  </div>
                </div>
              ) : (
                <Button
                  type="button"
                  className="ml-14 rounded-xl bg-emerald-800 text-white hover:bg-emerald-900 sm:ml-0"
                  disabled={busy || !walletBalance || Boolean(draft?.paymentId)}
                  onClick={() => void beginWalletPayment()}
                >
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <WalletIcon />}
                  {busy ? "Processing…" : "Pay with Wallet"}
                </Button>
              )}
            </div>
            {walletBalance && draft && walletBalance.balance < draft.total && (
              <p className="mt-3 border-t border-emerald-200 pt-3 text-xs text-slate-600">
                Add funds to your wallet, then return here to complete your booking.
              </p>
            )}
          </section>

          {draft?.paymentId && draft.paymentMethod === "card" && (
            <Button
              type="button"
              variant="outline"
              className="w-full rounded-xl"
              disabled={busy}
              onClick={() => void verifyPayment()}
            >
              {busy ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <ShieldCheck className="size-4" />
              )}
              Verify card payment
            </Button>
          )}

          {error && (
            <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">
              {error}
            </p>
          )}
          {draft?.paymentId &&
            draft.paymentMethod &&
            draft.paymentStatus &&
            isFailedStatus(draft.paymentStatus) && (
              <Button
                type="button"
                className="w-full rounded-xl"
                disabled={busy}
                onClick={() => {
                  if (draft.paymentMethod) void beginPayment(draft.paymentMethod);
                }}
              >
                {busy && <Loader2 className="size-4 animate-spin" />}
                Retry Payment
              </Button>
            )}
        </section>

        <aside className="h-fit rounded-2xl border border-slate-200 bg-slate-50 p-5">
          <h2 className="font-display text-lg font-bold">Booking summary</h2>
          {draft ? (
            <div className="mt-4 space-y-4">
              {draft.image && (
                <img src={draft.image} alt="" className="h-40 w-full rounded-xl object-cover" />
              )}
              <div>
                <p className="font-semibold">{draft.propertyTitle}</p>
                <p className="mt-1 text-sm text-slate-600">{draft.roomName}</p>
              </div>
              <div className="space-y-1 text-sm">
                <PaymentDetail label="Guest" value={draft.customerName || "Guest"} />
                <PaymentDetail label="Email" value={draft.customerEmail || "—"} />
              </div>
              <div className="space-y-2 border-y border-slate-200 py-4 text-sm">
                <PaymentDetail label="Check-in" value={formatShortDate(draft.checkIn)} />
                <PaymentDetail label="Check-out" value={formatShortDate(draft.checkOut)} />
                <PaymentDetail label="Nights" value={String(draft.numNights)} />
                <PaymentDetail label="Guests" value={String(draft.guests)} />
                <PaymentDetail
                  label="Booking reference"
                  value={draft.receiptCode || draft.reference}
                />
              </div>
              <div className="flex items-center justify-between font-semibold">
                <span>Total</span>
                <span className="font-display text-xl">{formatMoney(draft.total, "NGN")}</span>
              </div>
            </div>
          ) : (
            <p className="mt-3 text-sm text-slate-600">
              {error || "No booking details are available for this payment."}
            </p>
          )}
        </aside>
      </div>
    </main>
  );
}

function PaymentDetail({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <span className="text-slate-500">{label}</span>
      <span className="text-right font-medium text-slate-900">{value}</span>
    </div>
  );
}
