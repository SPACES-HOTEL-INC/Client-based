import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ArrowLeft, CalendarDays, Loader2, Minus, Plus } from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { Property, Room } from "@/lib/data";
import { formatMoney, nightsBetween, useSpaceaeon, type PaymentDraft } from "@/lib/spaces-store";
import { toast } from "sonner";
import {
  createBookingReservation,
  fetchRoomUnavailableDates,
  type RoomUnavailablePeriod,
} from "@/lib/api";
import axios from "axios";

const formatISODate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

const normalizeCheckInCode = (code: string | null | undefined) => {
  const trimmed = code?.trim();
  return trimmed ? trimmed.replace(/^SPC\s*[-–]\s*/i, "SPC-") : "";
};

const parseISODate = (value: string) => new Date(`${value}T00:00:00`);

const today = () => formatISODate(new Date());

const addDays = (value: string, days: number) => {
  const date = parseISODate(value);
  date.setDate(date.getDate() + days);
  return formatISODate(date);
};

const formatDateLabel = (value: string) =>
  new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" }).format(
    parseISODate(value),
  );

const getHttpStatus = (error: unknown): number | undefined => {
  if (typeof error !== "object" || error === null) return undefined;
  if ("status" in error && typeof error.status === "number") return error.status;
  if (
    "response" in error &&
    typeof error.response === "object" &&
    error.response !== null &&
    "status" in error.response &&
    typeof error.response.status === "number"
  ) {
    return error.response.status;
  }
  return undefined;
};

const getBookingErrorMessage = (error: unknown) => {
  const status = getHttpStatus(error);
  if (status === 400) return "Please check your booking details and try again.";
  if (status === 401) return "Your session has expired. Please sign in again.";
  if (status !== undefined) {
    return status >= 500
      ? "We couldn't create your reservation right now. Please try again later."
      : "Could not complete your booking. Please try again.";
  }
  if (axios.isAxiosError(error)) {
    return "We couldn't connect to the booking service. Please check your connection and try again.";
  }
  return error instanceof Error ? error.message : "Could not open the payment page.";
};

const getDateSegments = (value: string) => {
  const date = parseISODate(value);
  return {
    day: String(date.getDate()).padStart(2, "0"),
    month: String(date.getMonth() + 1).padStart(2, "0"),
    year: String(date.getFullYear()),
  };
};

const parseDateInput = (value: string): string | null => {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (!match) return null;

  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null;
  }

  return formatISODate(date);
};

const isUnavailableDate = (date: Date, periods: RoomUnavailablePeriod[]) => {
  const dateValue = formatISODate(date);
  return periods.some(
    ({ check_in_date, check_out_date }) =>
      dateValue >= check_in_date && dateValue <= check_out_date,
  );
};

const isUnavailableRange = (checkIn: string, checkOut: string, periods: RoomUnavailablePeriod[]) =>
  periods.some(
    ({ check_in_date, check_out_date }) => checkIn <= check_out_date && checkOut >= check_in_date,
  );

type Step = "dates" | "summary";

export function BookingDialog({
  property,
  room,
  open,
  onOpenChange,
}: {
  property: Property;
  room: Room;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const { currency, user, addBooking } = useSpaceaeon();
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>("dates");
  const [checkIn, setCheckIn] = useState(today);
  const [checkOut, setCheckOut] = useState(() => addDays(today(), 1));
  const [dateInputsValid, setDateInputsValid] = useState({ checkIn: true, checkOut: true });
  const [guests, setGuests] = useState(2);
  const [loading, setLoading] = useState(false);
  const [availabilityStatus, setAvailabilityStatus] = useState<"loading" | "loaded" | "error">(
    "loading",
  );
  const [availabilityPeriods, setAvailabilityPeriods] = useState<RoomUnavailablePeriod[]>([]);
  const [availabilityRequestId, setAvailabilityRequestId] = useState(0);
  const [reservedNoticeOpen, setReservedNoticeOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const defaultCheckIn = today();
    setCheckIn(defaultCheckIn);
    setCheckOut(addDays(defaultCheckIn, 1));
    setDateInputsValid({ checkIn: true, checkOut: true });
  }, [open]);

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    setAvailabilityStatus("loading");
    setAvailabilityPeriods([]);
    fetchRoomUnavailableDates(room.id)
      .then((periods) => {
        if (cancelled) return;
        setAvailabilityPeriods(periods);
        setAvailabilityStatus("loaded");
      })
      .catch((error: unknown) => {
        console.error("Could not load room availability:", error);
        if (!cancelled) setAvailabilityStatus("error");
      });

    return () => {
      cancelled = true;
    };
  }, [open, room.id, availabilityRequestId]);

  const nights = useMemo(() => nightsBetween(checkIn, checkOut), [checkIn, checkOut]);
  const subtotal = room.rate * nights;
  const total = subtotal;
  const minimumCheckOut = addDays(checkIn, 1);

  const reset = () => {
    setStep("dates");
    setLoading(false);
    setReservedNoticeOpen(false);
  };

  const updateCheckIn = (date: string) => {
    const nextCheckIn = date < today() ? today() : date;
    setCheckIn(nextCheckIn);
    if (checkOut <= nextCheckIn) {
      setCheckOut(addDays(nextCheckIn, 1));
      setDateInputsValid((current) =>
        current.checkOut ? current : { ...current, checkOut: true },
      );
    }
  };

  const updateCheckOut = (date: string) => {
    setCheckOut(date < minimumCheckOut ? minimumCheckOut : date);
  };

  const canContinueDates =
    dateInputsValid.checkIn && dateInputsValid.checkOut && checkIn >= today() && checkOut > checkIn;

  const continueToSummary = () => {
    if (!canContinueDates || availabilityStatus !== "loaded") return;
    if (isUnavailableRange(checkIn, checkOut, availabilityPeriods)) {
      setReservedNoticeOpen(true);
      return;
    }
    setStep("summary");
  };

  const pay = async () => {
    if (loading) return;
    setLoading(true);

    try {
      const booking = await createBookingReservation({
        room_id: room.id,
        property_id: property.id,
        check_in_date: checkIn,
        check_out_date: checkOut,
        num_guests: guests,
        special_requests: "",
        total_price: total,
      });
      if (!booking.id?.trim()) {
        throw new Error("The reservation could not be created. Please try again.");
      }

      const backendReference = normalizeCheckInCode(booking.spc_code);
      const reference = `PAY-${crypto.randomUUID()}`;
      const bookingNights = Number(booking.num_nights);
      const draft: PaymentDraft = {
        reference,
        propertyId: property.id,
        propertyTitle: property.title,
        image: property.images[0] ?? "",
        roomId: room.id,
        roomName: room.name,
        checkIn,
        checkOut,
        numNights: Number.isFinite(bookingNights) && bookingNights > 0 ? bookingNights : nights,
        guests,
        total,
        customerName: user.firstName,
        customerEmail: user.email,
        bookingId: booking.id,
        ...(backendReference ? { receiptCode: backendReference } : {}),
      };
      sessionStorage.setItem(`Spaceaeon.payment.${reference}`, JSON.stringify(draft));
      sessionStorage.setItem("Spaceaeon.payment.active", reference);
      addBooking({
        backendId: booking.id,
        ref: reference,
        propertyId: property.id,
        propertyTitle: property.title,
        image: property.images[0] ?? "",
        roomName: room.name,
        checkIn,
        checkOut,
        numNights: draft.numNights,
        guests,
        total: draft.total,
        status: "pending",
        paymentStatus: "pending",
        paymentDraftRef: reference,
        method: "Flutterwave",
      });
      onOpenChange(false);
      await navigate({
        to: "/payment",
        search: {
          reference,
          booking_id: "",
          status: "",
          tx_ref: "",
          transaction_id: "",
        },
      });
    } catch (error) {
      console.error("Could not open the payment page:", error);
      if (getHttpStatus(error) === 409) {
        setStep("dates");
        setAvailabilityRequestId((current) => current + 1);
        setReservedNoticeOpen(true);
      } else {
        toast.error(getBookingErrorMessage(error));
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(isOpen) => {
        onOpenChange(isOpen);
        if (!isOpen) setTimeout(reset, 250);
      }}
    >
      <DialogContent
        closeClassName="top-[max(1rem,env(safe-area-inset-top))] sm:top-4"
        overlayClassName="bg-black/45"
        className="fixed inset-0 z-50 flex h-[100dvh] max-h-[100dvh] w-full translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none border-0 bg-background p-0 shadow-xl sm:inset-auto sm:left-1/2 sm:top-1/2 sm:mx-auto sm:h-auto sm:w-[calc(100%-2rem)] sm:max-h-[88vh] sm:max-w-2xl sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl sm:border sm:p-0 lg:max-w-3xl"
      >
        <div className="shrink-0 border-b border-border px-4 pb-3 pt-[max(1rem,env(safe-area-inset-top))] sm:px-6 sm:pt-6 lg:px-8">
          <DialogHeader className="text-left">
            <DialogTitle className="pr-10 font-display text-xl">{property.title}</DialogTitle>
            <p className="text-sm text-muted-foreground">{room.name}</p>
          </DialogHeader>

          <div className="mt-3 flex items-center justify-between">
            <Button
              type="button"
              variant="ghost"
              className="-ml-2 h-9"
              disabled={loading}
              onClick={() => (step === "dates" ? onOpenChange(false) : setStep("dates"))}
            >
              <ArrowLeft className="size-4" />
              {step === "dates" ? "Back to property" : "Back to dates"}
            </Button>
            <p className="rounded-full bg-secondary px-3 py-1 text-xs font-medium text-muted-foreground">
              Step {step === "dates" ? "1" : "2"} of 2
            </p>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-6 lg:px-8">
          {step === "dates" && (
            <div className="mx-auto w-full max-w-2xl space-y-5">
              <section className="grid gap-4 rounded-2xl border border-border bg-card p-4 md:grid-cols-2 md:p-5">
                <DateStepper
                  label="Check In"
                  value={checkIn}
                  minDate={today()}
                  unavailablePeriods={availabilityPeriods}
                  onChange={updateCheckIn}
                  onValidityChange={(isValid) =>
                    setDateInputsValid((current) =>
                      current.checkIn === isValid ? current : { ...current, checkIn: isValid },
                    )
                  }
                />
                <div className="border-t border-border md:hidden" />
                <DateStepper
                  label="Check Out"
                  value={checkOut}
                  minDate={minimumCheckOut}
                  unavailablePeriods={availabilityPeriods}
                  onChange={updateCheckOut}
                  onValidityChange={(isValid) =>
                    setDateInputsValid((current) =>
                      current.checkOut === isValid ? current : { ...current, checkOut: isValid },
                    )
                  }
                />
              </section>

              {availabilityStatus === "error" && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm">
                  <p role="alert">We couldn&apos;t check availability. Please try again.</p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setAvailabilityRequestId((current) => current + 1)}
                  >
                    Retry
                  </Button>
                </div>
              )}

              <div className="flex items-center justify-between rounded-2xl border border-border p-4">
                <div>
                  <p className="font-medium">Guests</p>
                  <p className="text-sm text-muted-foreground">Max {room.occupancy}</p>
                </div>
                <div className="flex items-center gap-3">
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    className="size-10 rounded-full"
                    aria-label="Remove one guest"
                    disabled={guests <= 1}
                    onClick={() => setGuests((current) => Math.max(1, current - 1))}
                  >
                    <Minus className="size-4" />
                  </Button>
                  <span className="w-6 text-center text-lg font-semibold">{guests}</span>
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    className="size-10 rounded-full"
                    aria-label="Add one guest"
                    disabled={guests >= room.occupancy}
                    onClick={() => setGuests((current) => Math.min(room.occupancy, current + 1))}
                  >
                    <Plus className="size-4" />
                  </Button>
                </div>
              </div>

              <p className="rounded-xl bg-secondary px-4 py-3 text-center text-sm">
                <strong className="font-bold">
                  {nights} night{nights === 1 ? "" : "s"}
                </strong>
              </p>
            </div>
          )}

          {step === "summary" && (
            <div className="mx-auto grid w-full max-w-3xl gap-5 md:grid-cols-2 md:items-start md:gap-6">
              <section className="space-y-4 rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-5">
                <div>
                  <h2 className="font-display text-lg font-bold">Your stay</h2>
                  <p className="text-sm text-muted-foreground">
                    {property.title} · {room.name}
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <SummaryItem label="Check-in" value={formatDateLabel(checkIn)} />
                  <SummaryItem label="Check-out" value={formatDateLabel(checkOut)} />
                </div>
                <div className="flex items-center justify-between border-t border-border pt-3 text-sm">
                  <span className="text-muted-foreground">Nights · Guests</span>
                  <span className="font-semibold">
                    {nights} · {guests}
                  </span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">Booked by</span>
                  <span className="font-semibold">{user.firstName}</span>
                </div>
              </section>

              <section className="space-y-3 rounded-2xl border border-border bg-card p-4 text-sm sm:p-5">
                <h2 className="font-display text-lg font-bold">Price breakdown</h2>
                <Row
                  label={`${formatMoney(room.rate, currency)} × ${nights} nights`}
                  value={formatMoney(subtotal, currency)}
                />
                <div className="flex items-center justify-between border-t border-border pt-3 text-base font-semibold">
                  <span>Total</span>
                  <span>{formatMoney(total, currency)}</span>
                </div>
              </section>
            </div>
          )}
        </div>

        <div className="shrink-0 border-t border-border bg-background px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-4 lg:px-8">
          {step === "dates" ? (
            <Button
              type="button"
              className="h-12 w-full rounded-xl text-base"
              disabled={!canContinueDates || availabilityStatus !== "loaded"}
              onClick={continueToSummary}
            >
              Continue · {formatMoney(total, currency)}
            </Button>
          ) : (
            <Button
              type="button"
              className="h-12 w-full rounded-xl text-base"
              onClick={pay}
              disabled={loading}
            >
              {loading ? (
                <Loader2 className="size-5 animate-spin" />
              ) : (
                `Pay Now · ${formatMoney(total, currency)}`
              )}
            </Button>
          )}
        </div>
      </DialogContent>
      <Dialog open={reservedNoticeOpen} onOpenChange={setReservedNoticeOpen}>
        <DialogContent className="max-w-sm rounded-2xl p-6">
          <DialogHeader className="text-center">
            <DialogTitle className="font-display text-xl font-semibold">
              Space already reserved
            </DialogTitle>
            <p className="text-sm text-muted-foreground">
              This space is already booked for your selected dates. Please choose different dates.
            </p>
          </DialogHeader>
          <Button
            type="button"
            className="w-full rounded-xl"
            onClick={() => setReservedNoticeOpen(false)}
          >
            Choose different dates
          </Button>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}

function DateStepper({
  label,
  value,
  minDate,
  unavailablePeriods,
  onChange,
  onValidityChange,
}: {
  label: string;
  value: string;
  minDate: string;
  unavailablePeriods: RoomUnavailablePeriod[];
  onChange: (date: string) => void;
  onValidityChange: (isValid: boolean) => void;
}) {
  const date = parseISODate(value);
  const minimumDate = parseISODate(minDate);
  const [dateSegments, setDateSegments] = useState(() => getDateSegments(value));
  const [dateInputState, setDateInputState] = useState<"valid" | "incomplete" | "invalid">("valid");
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [displayMonth, setDisplayMonth] = useState(
    new Date(date.getFullYear(), date.getMonth(), 1),
  );

  useEffect(() => {
    setDateSegments(getDateSegments(value));
    setDateInputState("valid");
    const selectedDate = parseISODate(value);
    setDisplayMonth(new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1));
  }, [value]);

  const updateDateSegment = (segment: keyof typeof dateSegments, inputValue: string) => {
    const maxLength = segment === "year" ? 4 : 2;
    const nextSegments = {
      ...dateSegments,
      [segment]: inputValue.replace(/\D/g, "").slice(0, maxLength),
    };
    const isComplete =
      nextSegments.day.length === 2 &&
      nextSegments.month.length === 2 &&
      nextSegments.year.length === 4;
    const nextDate = isComplete
      ? parseDateInput(`${nextSegments.day}/${nextSegments.month}/${nextSegments.year}`)
      : null;
    const nextState = !isComplete
      ? "incomplete"
      : nextDate !== null && nextDate >= minDate
        ? "valid"
        : "invalid";

    setDateSegments(nextSegments);
    setDateInputState(nextState);
    onValidityChange(nextState === "valid");
    if (nextState === "valid" && nextDate) onChange(nextDate);
  };

  const endMonth = new Date(
    Math.max(new Date().getFullYear() + 10, minimumDate.getFullYear()),
    11,
    1,
  );
  const inputId = label.toLowerCase().replace(/\s+/g, "-");

  return (
    <div className="space-y-2">
      <span id={`${inputId}-label`} className="block text-sm font-medium">
        {label}
      </span>
      <div className="flex items-center gap-2">
        <div
          role="group"
          aria-labelledby={`${inputId}-label`}
          aria-invalid={dateInputState === "invalid"}
          aria-describedby={dateInputState === "invalid" ? `${inputId}-error` : undefined}
          className="flex h-11 min-w-0 flex-1 items-center rounded-lg border border-input bg-background px-2 focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50"
        >
          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={2}
            placeholder="dd"
            value={dateSegments.day}
            aria-label={`${label} day`}
            aria-invalid={dateInputState === "invalid"}
            aria-describedby={dateInputState === "invalid" ? `${inputId}-error` : undefined}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => updateDateSegment("day", event.target.value)}
            className="w-8 bg-transparent text-center outline-none placeholder:text-muted-foreground"
          />
          <span aria-hidden="true">/</span>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={2}
            placeholder="mm"
            value={dateSegments.month}
            aria-label={`${label} month`}
            aria-invalid={dateInputState === "invalid"}
            aria-describedby={dateInputState === "invalid" ? `${inputId}-error` : undefined}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => updateDateSegment("month", event.target.value)}
            className="w-8 bg-transparent text-center outline-none placeholder:text-muted-foreground"
          />
          <span aria-hidden="true">/</span>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={4}
            placeholder="yyyy"
            value={dateSegments.year}
            aria-label={`${label} year`}
            aria-invalid={dateInputState === "invalid"}
            aria-describedby={dateInputState === "invalid" ? `${inputId}-error` : undefined}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => updateDateSegment("year", event.target.value)}
            className="w-14 bg-transparent text-center outline-none placeholder:text-muted-foreground"
          />
        </div>
        <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              size="icon"
              variant="outline"
              className="size-11 shrink-0 rounded-lg"
              aria-label={`Choose ${label.toLowerCase()} date from calendar`}
            >
              <CalendarDays className="size-4" />
            </Button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            side="bottom"
            avoidCollisions
            collisionPadding={16}
            className="max-h-[min(var(--radix-popover-content-available-height),calc(100dvh-2rem))] w-auto max-w-[calc(100vw-2rem)] overflow-y-auto overscroll-contain rounded-2xl border-border p-3 shadow-xl sm:w-[22rem]"
          >
            <div className="px-3 pt-2">
              <p className="text-sm font-semibold">Choose {label.toLowerCase()}</p>
              <p className="text-xs text-muted-foreground">
                Select a date on or after {formatDateLabel(minDate)}.
              </p>
            </div>
            <Calendar
              mode="single"
              selected={date}
              month={displayMonth}
              onMonthChange={setDisplayMonth}
              onSelect={(nextDate) => {
                if (
                  nextDate &&
                  nextDate >= minimumDate &&
                  !isUnavailableDate(nextDate, unavailablePeriods)
                ) {
                  const nextValue = formatISODate(nextDate);
                  onChange(nextValue);
                  onValidityChange(true);
                  setDateInputState("valid");
                  setCalendarOpen(false);
                }
              }}
              disabled={(nextDate) =>
                nextDate < minimumDate || isUnavailableDate(nextDate, unavailablePeriods)
              }
              startMonth={new Date(minimumDate.getFullYear(), minimumDate.getMonth(), 1)}
              endMonth={endMonth}
              captionLayout="dropdown"
              weekStartsOn={1}
              formatters={{
                formatWeekdayName: (weekday) =>
                  new Intl.DateTimeFormat("en", { weekday: "short" }).format(weekday).slice(0, 2),
              }}
              classNames={{
                months: "relative flex w-full flex-col",
                month: "flex w-full flex-col gap-3",
                table: "block w-full border-collapse",
                weekdays: "grid w-full grid-cols-7 gap-1",
                weekday: "min-w-0 whitespace-nowrap px-0 text-center text-xs font-medium",
                week: "mt-1 grid w-full grid-cols-7 gap-1",
                day: "min-w-0 w-full p-0 text-center",
                day_button: "h-9 w-full min-w-0 whitespace-nowrap text-sm",
              }}
              className="w-full p-3 [--cell-size:2.5rem]"
            />
          </PopoverContent>
        </Popover>
      </div>
      {dateInputState === "invalid" && (
        <p id={`${inputId}-error`} className="text-xs text-destructive" role="alert">
          Enter a valid date in dd/mm/yyyy format on or after {formatDateLabel(minDate)}.
        </p>
      )}
    </div>
  );
}

function SummaryItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-secondary p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 font-semibold">{value}</p>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium">{value}</span>
    </div>
  );
}
