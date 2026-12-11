import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  fetchWalletBalance,
  fetchWalletTransactions,
  type WalletBalance,
  type WalletTransaction,
} from "./api";

export type Currency = "NGN" | "USD";
export const USD_RATE = 1600;

export type User = { firstName: string; email: string; guest: boolean };

export type Booking = {
  backendId?: string;
  receiptCode?: string;
  ref: string;
  propertyId: string;
  propertyTitle: string;
  image: string;
  roomName: string;
  checkIn: string;
  checkOut: string;
  numNights?: number;
  guests: number;
  total: number; // NGN
  subtotal?: number;
  serviceFee?: number;
  cautionFee?: number;
  status:
    | "active"
    | "confirmed"
    | "pending"
    | "awaiting_payment"
    | "checked_in"
    | "completed"
    | "past"
    | "cancelled";
  checkInCode?: string;
  checkedInAt?: string | null;
  checked_in_at?: string | null;
  paymentStatus?: string;
  paymentDraftRef?: string;
  method: string;
};

export type PaymentDraft = {
  reference: string;
  propertyId?: string;
  propertyTitle: string;
  image: string;
  roomId?: string;
  roomName: string;
  checkIn: string;
  checkOut: string;
  numNights: number;
  guests: number;
  total: number;
  subtotal: number;
  serviceFee: number;
  cautionFee: number;
  customerName: string;
  customerEmail: string;
  bookingId?: string;
  receiptCode?: string;
  paymentId?: string;
  paymentReference?: string;
  paymentStatus?: string;
  paymentMethod?: "card" | "bank_transfer";
  gatewayResponse?: Record<string, unknown> | null;
};

type WalletState = WalletBalance & {
  transactions: WalletTransaction[];
};

type Ctx = {
  user: User;
  currency: Currency;
  bookings: Booking[];
  favorites: string[];
  wallet: WalletState | null;
  hydrated: boolean;
  setCurrency: (c: Currency) => void;
  signIn: (firstName: string, email: string) => void;
  signOut: () => void;
  addBooking: (b: Booking) => void;
  replaceBookings: (bookings: Booking[]) => void;
  updateBookingStatus: (ref: string, status: Booking["status"]) => void;
  refreshWallet: () => Promise<void>;
  toggleFavorite: (id: string) => void;
};

const GUEST: User = { firstName: "Abubakar", email: "", guest: true };

const SpaceaeonContext = createContext<Ctx | null>(null);

const read = <T,>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};

export function SpaceaeonProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User>(GUEST);
  const [currency, setCurrencyState] = useState<Currency>("NGN");
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [wallet, setWallet] = useState<WalletState | null>(null);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setUser(read<User>("Spaceaeon.user", GUEST));
    setCurrencyState(read<Currency>("Spaceaeon.currency", "NGN"));
    setBookings(read<Booking[]>("Spaceaeon.bookings", []));
    setFavorites(read<string[]>("Spaceaeon.favorites", []));
    setHydrated(true);
  }, []);

  const refreshWallet = useCallback(async () => {
    const [balance, transactions] = await Promise.all([
      fetchWalletBalance(),
      fetchWalletTransactions(),
    ]);
    setWallet({ ...balance, transactions });
  }, []);

  const persist = (key: string, value: unknown) => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* ignore */
    }
  };

  const value = useMemo<Ctx>(
    () => ({
      user,
      currency,
      bookings,
      favorites,
      wallet,
      hydrated,
      setCurrency: (c) => {
        setCurrencyState(c);
        persist("Spaceaeon.currency", c);
      },
      signIn: (firstName, email) => {
        const next: User = { firstName, email, guest: false };
        setUser(next);
        persist("Spaceaeon.user", next);
      },
      signOut: () => {
        setUser(GUEST);
        persist("Spaceaeon.user", GUEST);
      },
      addBooking: (b) => {
        setBookings((prev) => {
          const next = [
            b,
            ...prev.filter(
              (booking) =>
                booking.ref !== b.ref && (!b.backendId || booking.backendId !== b.backendId),
            ),
          ];
          persist("Spaceaeon.bookings", next);
          return next;
        });
      },
      replaceBookings: (next) => {
        setBookings(next);
        persist("Spaceaeon.bookings", next);
      },
      updateBookingStatus: (ref, status) => {
        setBookings((prev) => {
          const next = prev.map((booking) =>
            booking.ref === ref ? { ...booking, status } : booking,
          );
          persist("Spaceaeon.bookings", next);
          return next;
        });
      },
      refreshWallet,
      toggleFavorite: (id) => {
        setFavorites((prev) => {
          const next = prev.includes(id) ? prev.filter((f) => f !== id) : [...prev, id];
          persist("Spaceaeon.favorites", next);
          return next;
        });
      },
    }),
    [user, currency, bookings, favorites, wallet, hydrated, refreshWallet],
  );

  return <SpaceaeonContext.Provider value={value}>{children}</SpaceaeonContext.Provider>;
}

export function useSpaceaeon() {
  const ctx = useContext(SpaceaeonContext);
  if (!ctx) throw new Error("useSpaceaeon must be used inside SpaceaeonProvider");
  return ctx;
}

export function formatMoney(ngn: number, currency: Currency) {
  if (currency === "USD") {
    const usd = ngn / USD_RATE;
    return `$${usd.toLocaleString("en-US", { maximumFractionDigits: usd < 100 ? 2 : 0 })}`;
  }
  return `₦${Math.round(ngn).toLocaleString("en-NG")}`;
}

export function makeRef() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789";
  let out = "";
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return `SPC - ${out}`;
}

export function nightsBetween(a: string, b: string) {
  const ms = new Date(b).getTime() - new Date(a).getTime();
  return Math.max(1, Math.round(ms / 86400000));
}
