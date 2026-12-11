import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  ArrowLeft,
  CalendarDays,
  Check,
  Copy,
  Loader2,
  MessageCircle,
  Send,
  Ticket,
  Users,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SignInRequiredModal } from "@/components/spaces/SignInRequiredModal";
import { Textarea } from "@/components/ui/textarea";
import { bookingChatService, type BookingChatMessage } from "@/lib/booking-chat-service";
import { cancelBookingReservation, fetchMyBookings } from "@/lib/api";
import { formatMoney, nightsBetween, useSpaceaeon, type Booking } from "@/lib/spaces-store";
import { useAuth } from "@/hooks/useAuth";

export const Route = createFileRoute("/bookings")({
  head: () => ({
    meta: [
      { title: "Your bookings — Spaceaeon" },
      {
        name: "description",
        content: "Track active, pending and past reservations with your Spaceaeon booking passes.",
      },
      { property: "og:title", content: "Your bookings — Spaceaeon" },
      {
        property: "og:description",
        content: "Active, pending and completed guest stays in one place.",
      },
    ],
  }),
  component: BookingsPage,
});

function canCancelBooking(booking: Booking) {
  const today = new Date();
  const todayString = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const status = booking.status.toLowerCase();
  const paymentIsVerified =
    !booking.paymentStatus ||
    ["success", "successful", "paid", "completed"].includes(booking.paymentStatus.toLowerCase());
  return (
    (status === "active" || status === "confirmed") &&
    !booking.checkedInAt &&
    !booking.checked_in_at &&
    paymentIsVerified &&
    booking.checkIn >= todayString
  );
}

function isActiveBooking(booking: Booking) {
  return ["active", "confirmed", "checked_in"].includes(booking.status.toLowerCase());
}

function hasPaidBooking(booking: Booking) {
  return ["success", "successful", "paid", "completed"].includes(
    booking.paymentStatus?.toLowerCase() ?? "",
  );
}

function canChatWithHotel(booking: Booking) {
  return isActiveBooking(booking) && hasPaidBooking(booking) && Boolean(booking.backendId);
}

function getRecordValue(record: Record<string, unknown>, key: string) {
  const value = record[key];
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function getString(record: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function mapGuestBooking(
  raw: Record<string, unknown>,
  existing: Booking | undefined,
): Booking | null {
  const id = getString(raw, "id", "booking_id");
  if (!id) return null;

  const rawStatus = getString(raw, "status").toLowerCase();
  const status: Booking["status"] = [
    "active",
    "confirmed",
    "pending",
    "awaiting_payment",
    "checked_in",
    "completed",
    "past",
    "cancelled",
  ].includes(rawStatus)
    ? (rawStatus as Booking["status"])
    : "pending";
  const property = getRecordValue(raw, "property") ?? {};
  const room = getRecordValue(raw, "room") ?? {};
  const payment = getRecordValue(raw, "payment");
  const propertyImages = property["images"];
  const imageFromProperty =
    Array.isArray(propertyImages) && typeof propertyImages[0] === "string" ? propertyImages[0] : "";
  const checkInCode = getString(raw, "spc_code", "check_in_code");
  const paymentStatus =
    getString(raw, "payment_status") ||
    (payment ? getString(payment, "status") : "") ||
    (["active", "confirmed", "checked_in", "completed"].includes(status) ? "paid" : "pending");
  const numNights = Number(raw["num_nights"] ?? existing?.numNights);
  const checkedInAt =
    getString(raw, "checked_in_at", "checkedInAt") || existing?.checkedInAt || null;
  const existingBooking = existing ? { ...existing } : undefined;
  if (["pending", "awaiting_payment"].includes(status) && existingBooking) {
    delete existingBooking.checkInCode;
    delete existingBooking.receiptCode;
  }

  return {
    ...existingBooking,
    backendId: id,
    ref: existing?.ref ?? `BOOKING-${id}`,
    propertyId:
      getString(raw, "property_id") || getString(property, "id") || existing?.propertyId || "",
    propertyTitle:
      getString(raw, "property_title", "hotel_name", "space_name") ||
      getString(property, "title", "name", "hotel_name") ||
      existing?.propertyTitle ||
      "Accommodation",
    image:
      getString(raw, "image_url", "property_image") ||
      getString(property, "image_url", "image") ||
      imageFromProperty ||
      existing?.image ||
      "",
    roomName:
      getString(raw, "room_name") ||
      getString(room, "title", "name") ||
      existing?.roomName ||
      "Room",
    checkIn: getString(raw, "check_in_date", "check_in", "checkIn") || existing?.checkIn || "",
    checkOut: getString(raw, "check_out_date", "check_out", "checkOut") || existing?.checkOut || "",
    ...(Number.isFinite(numNights) && numNights > 0 ? { numNights } : {}),
    guests: Number(raw["num_guests"] ?? raw["guests"] ?? existing?.guests) || 1,
    total: Number(raw["total_price"] ?? existing?.total ?? 0),
    status,
    ...(checkInCode && !["pending", "awaiting_payment"].includes(status)
      ? { checkInCode, receiptCode: checkInCode }
      : {}),
    checkedInAt,
    checked_in_at: checkedInAt || existing?.checked_in_at || null,
    paymentStatus,
    ...(existing?.paymentDraftRef ? { paymentDraftRef: existing.paymentDraftRef } : {}),
    method: getString(raw, "payment_method") || existing?.method || "Flutterwave",
  };
}

function formatBookingDate(value: string) {
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(`${value}T00:00:00`));
}

function formatReceiptDate(value: string) {
  if (!value) return "—";
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return "—";
  return `${String(date.getDate()).padStart(2, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${date.getFullYear()}`;
}

function formatMessageTime(value: string) {
  return new Intl.DateTimeFormat("en", { hour: "numeric", minute: "2-digit" }).format(
    new Date(value),
  );
}

function BookingsPage() {
  const { bookings, hydrated, currency, updateBookingStatus, replaceBookings, refreshWallet } =
    useSpaceaeon();
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [tab, setTab] = useState("active");
  const [selectedBooking, setSelectedBooking] = useState<Booking | null>(null);
  const [chatBooking, setChatBooking] = useState<Booking | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Booking | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({});
  const [pastChatBookingIds, setPastChatBookingIds] = useState<string[]>([]);
  const [loadingBookings, setLoadingBookings] = useState(true);
  const bookingsLoadedForEmail = useRef("");

  useEffect(() => {
    if (!hydrated || authLoading || !user?.email) return;
    if (bookingsLoadedForEmail.current === user.email) return;
    bookingsLoadedForEmail.current = user.email;
    let cancelled = false;

    const loadBookings = async () => {
      setLoadingBookings(true);
      try {
        const remoteBookings = await fetchMyBookings();
        if (cancelled) return;
        const existingById = new Map(
          bookings
            .filter((booking) => booking.backendId)
            .map((booking) => [booking.backendId!, booking]),
        );
        replaceBookings(
          remoteBookings
            .map((booking) =>
              mapGuestBooking(booking, existingById.get(getString(booking, "id", "booking_id"))),
            )
            .filter((booking): booking is Booking => booking !== null),
        );
      } catch (error) {
        console.error("Could not load guest bookings:", error);
        toast.error("Could not refresh your bookings. Please try again.");
      } finally {
        if (!cancelled) setLoadingBookings(false);
      }
    };

    void loadBookings();
    return () => {
      cancelled = true;
    };
  }, [authLoading, bookings, hydrated, replaceBookings, user?.email]);

  const buckets: { active: Booking[]; pending: Booking[]; past: Booking[] } = {
    active: bookings.filter(isActiveBooking),
    pending: bookings.filter((booking) =>
      ["pending", "awaiting_payment"].includes(booking.status.toLowerCase()),
    ),
    past: bookings.filter((booking) =>
      ["past", "completed", "cancelled"].includes(booking.status.toLowerCase()),
    ),
  };

  useEffect(() => {
    if (!hydrated || tab !== "active") return;
    let cancelled = false;

    const refreshUnreadCounts = async () => {
      const activeBookings = bookings.filter(canChatWithHotel);
      const counts = await Promise.all(
        activeBookings.map(async (booking) => {
          const bookingId = booking.backendId!;
          try {
            const result = await bookingChatService.getMessages(bookingId);
            return [
              bookingId,
              bookingChatService.getUnreadCount(bookingId, result.messages),
            ] as const;
          } catch (error) {
            console.error("Could not load unread booking chat messages:", error);
            return [bookingId, 0] as const;
          }
        }),
      );
      if (!cancelled) setUnreadCounts(Object.fromEntries(counts));
    };

    void refreshUnreadCounts();
    const intervalId = window.setInterval(() => void refreshUnreadCounts(), 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [bookings, hydrated, tab]);

  useEffect(() => {
    if (!hydrated || tab !== "past") return;
    let cancelled = false;

    const loadPastChatHistory = async () => {
      const pastBookings = bookings.filter(
        (booking) =>
          ["past", "completed", "cancelled"].includes(booking.status.toLowerCase()) &&
          Boolean(booking.backendId),
      );
      const conversations = await Promise.all(
        pastBookings.map(async (booking) => {
          try {
            const result = await bookingChatService.getMessages(booking.backendId!);
            return result.messages.length > 0 ? booking.backendId! : null;
          } catch (error) {
            console.error("Could not load past booking chat history:", error);
            return null;
          }
        }),
      );
      if (!cancelled) {
        setPastChatBookingIds(conversations.filter((id): id is string => id !== null));
      }
    };

    void loadPastChatHistory();
    return () => {
      cancelled = true;
    };
  }, [bookings, hydrated, tab]);

  if (authLoading) {
    return (
      <div className="grid min-h-[50vh] place-items-center">
        <Loader2 className="size-6 animate-spin text-primary" />
      </div>
    );
  }

  if (!user?.email) {
    return (
      <div className="min-h-[50vh]">
        <SignInRequiredModal isOpen onClose={() => navigate({ to: "/" })} />
      </div>
    );
  }

  const handleCancel = async () => {
    if (!cancelTarget || cancelling) return;
    if (!cancelTarget.backendId) {
      toast.error("This booking is missing its backend ID and cannot be cancelled here.");
      return;
    }

    setCancelling(true);
    try {
      await cancelBookingReservation(cancelTarget.backendId);
      updateBookingStatus(cancelTarget.ref, "cancelled");
      toast.success("Booking cancelled.");
      setSelectedBooking(null);
      setCancelTarget(null);
      try {
        await refreshWallet();
      } catch (walletError) {
        console.error("Could not refresh wallet after booking cancellation:", walletError);
        toast.error("Booking cancelled, but wallet balance could not be refreshed.");
      }
    } catch (error) {
      console.error("Booking cancellation failed:", error);
      toast.error("Could not cancel this booking. Please try again.");
    } finally {
      setCancelling(false);
    }
  };

  const openChat = (booking: Booking) => {
    if (!booking.backendId) {
      toast.error("This booking is missing its booking ID, so chat is unavailable.");
      return;
    }
    try {
      bookingChatService.markAsRead(booking.backendId);
    } catch (error) {
      console.error("Could not update booking chat read status:", error);
    }
    setUnreadCounts((current) => ({ ...current, [booking.backendId!]: 0 }));
    setChatBooking(booking);
  };

  return (
    <div className="mx-auto max-w-5xl px-5 pt-6 md:px-10">
      <h1 className="font-display text-2xl font-bold">Your bookings</h1>

      <Tabs value={tab} onValueChange={setTab} className="mt-4">
        <TabsList className="grid w-full grid-cols-3 rounded-full">
          <TabsTrigger value="active" className="rounded-full">
            Active {buckets.active.length ? `(${buckets.active.length})` : ""}
          </TabsTrigger>
          <TabsTrigger value="pending" className="rounded-full">
            Pending {buckets.pending.length ? `(${buckets.pending.length})` : ""}
          </TabsTrigger>
          <TabsTrigger value="past" className="rounded-full">
            Past
          </TabsTrigger>
        </TabsList>

        {(["active", "pending", "past"] as const).map((key) => (
          <TabsContent key={key} value={key} className="mt-5 space-y-4">
            {!hydrated || loadingBookings ? (
              <div className="h-32 animate-pulse rounded-3xl bg-muted" />
            ) : buckets[key].length === 0 ? (
              <EmptyState label={key} />
            ) : (
              buckets[key].map((booking) => (
                <BookingCard
                  key={booking.ref}
                  booking={booking}
                  onSelect={() =>
                    canChatWithHotel(booking) ? openChat(booking) : setSelectedBooking(booking)
                  }
                  onCancel={() => setCancelTarget(booking)}
                  onCompletePayment={() =>
                    navigate({
                      to: "/payment",
                      search: {
                        reference: "",
                        booking_id: booking.backendId ?? "",
                        status: "",
                        tx_ref: "",
                        transaction_id: "",
                      },
                    })
                  }
                  onChat={() => openChat(booking)}
                  unreadCount={booking.backendId ? (unreadCounts[booking.backendId] ?? 0) : 0}
                  hasPastChatHistory={
                    Boolean(booking.backendId) && pastChatBookingIds.includes(booking.backendId!)
                  }
                />
              ))
            )}
          </TabsContent>
        ))}
      </Tabs>

      <Dialog
        open={selectedBooking !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedBooking(null);
        }}
      >
        {selectedBooking && (
          <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto rounded-3xl">
            <DialogHeader className="pr-7 text-left">
              <DialogTitle className="font-display text-xl">Platform Booking Receipt</DialogTitle>
              <DialogDescription>
                Payment receipt and reservation details for {selectedBooking.propertyTitle}.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-5">
              <div className="flex items-center gap-4 rounded-2xl bg-muted/50 p-4">
                {selectedBooking.image && (
                  <img
                    src={selectedBooking.image}
                    alt=""
                    className="size-16 shrink-0 rounded-xl object-cover"
                  />
                )}
                <div className="min-w-0">
                  <h2 className="truncate font-display font-semibold">
                    {selectedBooking.propertyTitle}
                  </h2>
                  <p className="truncate text-sm text-muted-foreground">
                    {selectedBooking.roomName}
                  </p>
                </div>
              </div>

              <div className="space-y-3 rounded-2xl border border-dashed border-border p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  BOOKING REFERENCE
                </p>
                <p className="font-display text-xl font-bold">
                  {["pending", "awaiting_payment"].includes(selectedBooking.status.toLowerCase())
                    ? selectedBooking.ref
                    : selectedBooking.checkInCode ||
                      selectedBooking.backendId ||
                      selectedBooking.ref}
                </p>
              </div>

              <div className="space-y-3 text-sm">
                <ReceiptRow label="Check-In" value={formatReceiptDate(selectedBooking.checkIn)} />
                <ReceiptRow label="Check-Out" value={formatReceiptDate(selectedBooking.checkOut)} />
                <ReceiptRow
                  label="Nights"
                  value={String(
                    selectedBooking.numNights ??
                      nightsBetween(selectedBooking.checkIn, selectedBooking.checkOut),
                  )}
                />
                <ReceiptRow label="Guests" value={String(selectedBooking.guests)} />
                <ReceiptRow label="Payment method" value={selectedBooking.method} />
              </div>

              <section className="space-y-3 rounded-2xl border border-border p-4">
                <h3 className="font-display font-semibold">Financial breakdown</h3>
                {selectedBooking.subtotal !== undefined &&
                selectedBooking.serviceFee !== undefined &&
                selectedBooking.cautionFee !== undefined ? (
                  <>
                    <MoneyRow
                      label="Accommodation"
                      amount={selectedBooking.subtotal}
                      currency={currency}
                    />
                    <MoneyRow
                      label="Service fee"
                      amount={selectedBooking.serviceFee}
                      currency={currency}
                    />
                    <MoneyRow
                      label="Caution fee"
                      amount={selectedBooking.cautionFee}
                      currency={currency}
                    />
                    <div className="border-t border-border pt-3">
                      <MoneyRow
                        label="Total"
                        amount={selectedBooking.total}
                        currency={currency}
                        strong
                      />
                    </div>
                  </>
                ) : (
                  <MoneyRow
                    label="Total"
                    amount={selectedBooking.total}
                    currency={currency}
                    strong
                  />
                )}
              </section>

              {canCancelBooking(selectedBooking) && (
                <Button
                  type="button"
                  variant="destructive"
                  className="w-full rounded-xl"
                  onClick={() => setCancelTarget(selectedBooking)}
                >
                  <XCircle className="size-4" />
                  Cancel Booking
                </Button>
              )}

              <Button
                type="button"
                className="w-full rounded-xl"
                onClick={() => setSelectedBooking(null)}
              >
                Done
              </Button>
            </div>
          </DialogContent>
        )}
      </Dialog>

      <Dialog
        open={chatBooking !== null}
        onOpenChange={(open) => {
          if (!open) setChatBooking(null);
        }}
      >
        {chatBooking && (
          <DialogContent className="flex h-[min(90vh,900px)] max-w-6xl flex-col overflow-hidden rounded-3xl p-0">
            <DialogHeader className="shrink-0 border-b border-border px-5 py-4 text-left">
              <Button
                type="button"
                variant="ghost"
                className="mb-2 w-fit rounded-xl px-2"
                onClick={() => setChatBooking(null)}
              >
                <ArrowLeft className="size-4" />
                Back to Bookings
              </Button>
              <DialogTitle className="font-display text-xl">
                {isActiveBooking(chatBooking)
                  ? "Active Booking & Hotel Chat"
                  : "Booking chat history"}
              </DialogTitle>
              <DialogDescription>
                Conversation for booking {chatBooking.backendId}.
              </DialogDescription>
            </DialogHeader>
            <BookingChat
              key={chatBooking.backendId}
              booking={chatBooking}
              isReadOnly={!canChatWithHotel(chatBooking)}
            />
          </DialogContent>
        )}
      </Dialog>

      <AlertDialog
        open={cancelTarget !== null}
        onOpenChange={(open) => {
          if (!open && !cancelling) setCancelTarget(null);
        }}
      >
        <AlertDialogContent className="rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel this booking?</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to cancel this booking?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cancelling}>Keep booking</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={cancelling}
              onClick={(event) => {
                event.preventDefault();
                void handleCancel();
              }}
            >
              {cancelling && <Loader2 className="size-4 animate-spin" />}
              Confirm cancellation
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function BookingCard({
  booking,
  onSelect,
  onCancel,
  onCompletePayment,
  onChat,
  unreadCount,
  hasPastChatHistory,
}: {
  booking: Booking;
  onSelect: () => void;
  onCancel: () => void;
  onCompletePayment: () => void;
  onChat: () => void;
  unreadCount: number;
  hasPastChatHistory: boolean;
}) {
  const { currency } = useSpaceaeon();
  return (
    <article className="card-elevated overflow-hidden rounded-3xl">
      <button
        type="button"
        onClick={onSelect}
        className="grid w-full grid-cols-[88px_minmax(0,1fr)] gap-4 p-4 text-left transition-colors hover:bg-muted/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        aria-label={`View booking ${booking.ref} for ${booking.propertyTitle}`}
      >
        <img
          src={booking.image}
          alt={booking.propertyTitle}
          loading="lazy"
          width={1200}
          height={800}
          className="size-22 h-full w-22 rounded-2xl object-cover"
        />
        <div className="min-w-0 space-y-1.5">
          <div className="flex items-start justify-between gap-3">
            <p className="truncate font-display font-semibold">{booking.propertyTitle}</p>
            <Badge variant="secondary" className="shrink-0 rounded-full text-[11px] capitalize">
              {booking.status === "pending" || booking.status === "awaiting_payment"
                ? "Pending payment"
                : booking.status.replaceAll("_", " ")}
            </Badge>
          </div>
          <p className="truncate text-xs text-muted-foreground">{booking.roomName}</p>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <CalendarDays className="size-3.5" /> {formatReceiptDate(booking.checkIn)} –{" "}
            {formatReceiptDate(booking.checkOut)}
          </p>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Users className="size-3.5" /> {booking.guests} guest{booking.guests > 1 ? "s" : ""}
          </p>
          <div className="flex items-center justify-between pt-1">
            <span className="flex items-center gap-1.5 text-xs font-medium text-primary">
              <Ticket className="size-3.5" />{" "}
              {isActiveBooking(booking) ? booking.checkInCode || booking.ref : booking.ref}
            </span>
            <span className="font-display font-semibold">
              {formatMoney(booking.total, currency)}
            </span>
          </div>
        </div>
      </button>
      {(booking.status === "pending" ||
        booking.status === "awaiting_payment" ||
        isActiveBooking(booking) ||
        ["past", "completed", "cancelled"].includes(booking.status)) && (
        <div className="flex flex-wrap justify-end gap-2 border-t border-border px-4 py-3">
          {(booking.status === "pending" || booking.status === "awaiting_payment") && (
            <Button
              type="button"
              size="sm"
              className="rounded-xl"
              disabled={!booking.backendId}
              onClick={onCompletePayment}
            >
              Complete Payment
            </Button>
          )}
          {canChatWithHotel(booking) && (
            <>
              {booking.checkInCode && (
                <span className="mr-auto self-center text-sm font-semibold text-primary">
                  Check-in code: {booking.checkInCode}
                </span>
              )}
              <Button type="button" size="sm" className="rounded-xl" onClick={onChat}>
                <MessageCircle className="size-4" />
                Chat with Hotel
                {unreadCount > 0 && (
                  <span className="ml-1 grid min-w-5 place-items-center rounded-full bg-primary-foreground px-1 text-[10px] font-bold text-primary">
                    {unreadCount > 99 ? "99+" : unreadCount}
                  </span>
                )}
              </Button>
            </>
          )}
          {["past", "completed", "cancelled"].includes(booking.status.toLowerCase()) &&
            hasPastChatHistory && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="rounded-xl"
                onClick={onChat}
              >
                <MessageCircle className="size-4" />
                View chat history
              </Button>
            )}
          {canCancelBooking(booking) && (
            <Button
              type="button"
              variant="destructive"
              size="sm"
              className="rounded-xl"
              onClick={onCancel}
            >
              <XCircle className="size-4" />
              Cancel Booking
            </Button>
          )}
        </div>
      )}
    </article>
  );
}

function BookingChat({ booking, isReadOnly }: { booking: Booking; isReadOnly: boolean }) {
  const bookingId = booking.backendId ?? "";
  const [messages, setMessages] = useState<BookingChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState("");
  const [messageSource, setMessageSource] = useState<"remote" | "local">("remote");
  const [copied, setCopied] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const loadMessages = useCallback(
    async (silent = false) => {
      if (!bookingId) {
        setChatError("This booking is missing its booking ID.");
        setLoading(false);
        return;
      }
      try {
        const result = await bookingChatService.getMessages(bookingId);
        setMessages(result.messages);
        setMessageSource(result.source);
        setChatError("");
        if (!isReadOnly) bookingChatService.markAsRead(bookingId);
      } catch (error) {
        console.error("Could not load booking chat messages:", error);
        if (!silent) setChatError("Messages could not be loaded. Please try again.");
      } finally {
        setLoading(false);
      }
    },
    [bookingId, isReadOnly],
  );

  useEffect(() => {
    void loadMessages();
    const intervalId = isReadOnly
      ? undefined
      : window.setInterval(() => void loadMessages(true), 15_000);
    return () => {
      if (intervalId !== undefined) window.clearInterval(intervalId);
    };
  }, [isReadOnly, loadMessages]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text || isReadOnly || loading || sending) return;
    setSending(true);
    try {
      const result = await bookingChatService.sendMessage(bookingId, text);
      setMessages((current) => {
        const byId = new Map(current.map((message) => [message.id, message]));
        for (const message of result.messages) byId.set(message.id, message);
        return [...byId.values()].sort(
          (first, second) =>
            new Date(first.created_at).getTime() - new Date(second.created_at).getTime(),
        );
      });
      setMessageSource(result.source);
      setDraft("");
    } catch (error) {
      console.error("Could not send booking chat message:", error);
      toast.error("Your message could not be sent. Please try again.");
    } finally {
      setSending(false);
    }
  };

  const handleCopyCode = async () => {
    if (!booking.checkInCode) return;
    try {
      await navigator.clipboard.writeText(booking.checkInCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch (error) {
      console.error("Could not copy check-in code:", error);
      toast.error("Could not copy the check-in code.");
    }
  };

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  };

  const quickPrompts = [
    "What time is check-in?",
    "Request early check-in",
    "Directions to the property",
  ];

  return (
    <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto p-4 md:grid-cols-[minmax(16rem,0.8fr)_minmax(0,1.4fr)] md:overflow-hidden">
      <aside className="space-y-4 rounded-2xl border border-border p-4 md:overflow-y-auto md:p-5">
        <div className="overflow-hidden rounded-xl">
          <img
            src={booking.image}
            alt={booking.propertyTitle}
            className="h-40 w-full object-cover"
          />
        </div>
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {isReadOnly ? "Booking Ticket" : "Active Booking Ticket"}
          </p>
          <h2 className="mt-1 font-display text-lg font-bold">{booking.propertyTitle}</h2>
          <p className="text-sm text-muted-foreground">{booking.roomName}</p>
        </div>
        <div className="space-y-3 text-sm">
          <ReceiptRow label="Check-in" value={formatReceiptDate(booking.checkIn)} />
          <ReceiptRow label="Check-out" value={formatReceiptDate(booking.checkOut)} />
          <ReceiptRow
            label="Guests"
            value={`${booking.guests} guest${booking.guests === 1 ? "" : "s"}`}
          />
          <ReceiptRow label="Total paid" value={formatMoney(booking.total, "NGN")} />
        </div>
        <div className="rounded-2xl bg-primary/10 p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-primary">
            Check-in SPC code
          </p>
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="font-display text-lg font-bold text-primary">
              {booking.checkInCode || "Not available"}
            </span>
            {booking.checkInCode && (
              <Button
                type="button"
                size="icon"
                variant="outline"
                className="size-9 shrink-0 rounded-xl"
                onClick={() => void handleCopyCode()}
                aria-label="Copy check-in SPC code"
              >
                {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
              </Button>
            )}
          </div>
        </div>
      </aside>

      <section className="flex min-h-[30rem] flex-col overflow-hidden rounded-2xl border border-border md:min-h-0">
        <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div className="min-w-0">
            <p className="truncate font-semibold">{booking.propertyTitle}</p>
            <p className="text-xs text-muted-foreground">Active Booking Support</p>
          </div>
          <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-700">
            <span className="size-1.5 rounded-full bg-emerald-500" />
            Session active
          </span>
        </header>

        {messageSource === "local" && !isReadOnly && (
          <p className="border-b border-border bg-muted/50 px-4 py-2 text-xs text-muted-foreground">
            Hotel chat is not available yet. Messages are saved on this device and are not delivered
            to the hotel.
          </p>
        )}
        {messages.some((message) => message.local_only) && messageSource === "remote" && (
          <p className="border-b border-border bg-muted/50 px-4 py-2 text-xs text-muted-foreground">
            Some messages were saved on this device while hotel chat was unavailable and have not
            been delivered.
          </p>
        )}
        {isReadOnly && (
          <p className="border-b border-border bg-muted/50 px-4 py-2 text-xs text-muted-foreground">
            Stay completed — chat closed
          </p>
        )}
        {chatError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 px-4 pt-3 text-sm text-destructive"
          >
            <span>{chatError}</span>
            <Button type="button" size="sm" variant="outline" onClick={() => void loadMessages()}>
              Retry
            </Button>
          </div>
        )}

        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {loading ? (
            <Loader2 className="size-5 animate-spin text-primary" />
          ) : messages.length ? (
            messages.map((message) => {
              const isGuestMessage = message.sender_role === "guest";
              return (
                <div
                  key={message.id}
                  className={`flex flex-col ${isGuestMessage ? "items-end" : "items-start"}`}
                >
                  <span className="mb-1 px-1 text-[11px] font-medium text-muted-foreground">
                    {isGuestMessage ? "You" : message.sender_name || "Hotel / Receptionist"}
                  </span>
                  <div
                    className={`max-w-[88%] whitespace-pre-wrap break-words rounded-2xl px-4 py-2.5 text-sm ${
                      isGuestMessage
                        ? "bg-primary text-primary-foreground"
                        : "bg-secondary text-secondary-foreground"
                    }`}
                  >
                    {message.content}
                  </div>
                  <time className="mt-1 px-1 text-[10px] text-muted-foreground">
                    {formatMessageTime(message.created_at)}
                  </time>
                </div>
              );
            })
          ) : (
            <div className="grid min-h-32 place-items-center text-center text-sm text-muted-foreground">
              {isReadOnly
                ? "No saved conversation history."
                : "No messages yet. Start the conversation."}
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        {!isReadOnly && !loading && messages.length === 0 && !chatError && (
          <div className="flex flex-wrap gap-2 px-4 pb-3">
            {quickPrompts.map((prompt) => (
              <button
                key={prompt}
                type="button"
                className="rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted"
                onClick={() => setDraft(prompt)}
              >
                {prompt}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={send} className="flex items-end gap-2 border-t border-border p-3">
          <Textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleComposerKeyDown}
            placeholder={
              isReadOnly
                ? "Stay completed — chat closed"
                : "Type a message (Enter to send, Shift+Enter for a new line)"
            }
            disabled={isReadOnly || loading || sending || Boolean(chatError)}
            rows={2}
            className="max-h-32 min-h-11 resize-y rounded-xl bg-secondary text-sm"
          />
          <Button
            type="submit"
            size="icon"
            className="size-11 shrink-0 rounded-xl"
            aria-label="Send message"
            disabled={isReadOnly || loading || sending || Boolean(chatError) || !draft.trim()}
          >
            {sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
          </Button>
        </form>
      </section>
    </div>
  );
}

function ReceiptRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium">{value}</span>
    </div>
  );
}

function MoneyRow({
  label,
  amount,
  currency,
  strong = false,
}: {
  label: string;
  amount: number;
  currency: "NGN" | "USD";
  strong?: boolean;
}) {
  return (
    <div className={`flex items-center justify-between text-sm ${strong ? "font-semibold" : ""}`}>
      <span className={strong ? "" : "text-muted-foreground"}>{label}</span>
      <span>{formatMoney(amount, currency)}</span>
    </div>
  );
}

function EmptyState({ label }: { label: string }) {
  return (
    <div className="card-elevated flex flex-col items-center gap-3 px-6 py-14 text-center">
      <span className="grid size-14 place-items-center rounded-2xl bg-accent text-primary">
        <Ticket className="size-6" />
      </span>
      <p className="font-display text-lg font-semibold">No {label} bookings</p>
      <p className="max-w-xs text-sm text-muted-foreground">
        When you reserve a stay it appears here with your booking pass and reference code.
      </p>
      <Button asChild className="rounded-xl">
        <Link to="/search">Explore Spaceaeon</Link>
      </Button>
    </div>
  );
}
