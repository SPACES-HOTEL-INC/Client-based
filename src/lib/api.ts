import {
  getPropertyDisplayName,
  normalizePropertyType,
  properties,
  type Property as FrontProperty,
  type Room as FrontRoom,
} from "./data";
import axios, {
  InternalAxiosRequestConfig,
  AxiosResponse,
  AxiosError,
  AxiosRequestConfig,
} from "axios";

// 1. Define clean base URL enforcing HTTPS and avoiding duplicate path segments
function resolveApiBase(value: string | undefined) {
  const base = value?.trim() || "https://backend.spaceaeon.online";
  const url = new URL(base);
  const isLocalhost = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);

  if (url.protocol === "http:" && (!import.meta.env.DEV || !isLocalhost)) {
    url.protocol = "https:";
  }

  return url.toString().replace(/\/$/, "");
}

// Base URL without /api/v1 so we can append it cleanly
export const API_BASE = resolveApiBase(
  import.meta.env.VITE_API_URL || "https://backend.spaceaeon.online",
);

// Simple in-memory cache for GET results (stale-while-revalidate)
const CACHE_TTL = 30 * 1000; // 30s
const cache = new Map<string, { ts: number; data: any }>();

function getCacheKey(path: string, qs?: URLSearchParams) {
  return qs && qs.toString() ? `${path}?${qs.toString()}` : path;
}

type BackendProperty = Record<string, any>;
type BackendRoom = Record<string, any>;

function mapRoom(b: BackendRoom): FrontRoom {
  const id = String(b.id ?? b._id ?? "");
  const name = b.title ?? b.name ?? "Room";
  const occupancy = b.capacity ?? b.occupancy ?? 2;
  const bed = b.bed ?? "1 King bed";
  const size = b.size ?? 25;
  const amenities = b.amenities ?? [];
  const rate = Math.round(b.price_per_night ?? b.price ?? 0);
  const images = Array.isArray(b.images)
    ? b.images.filter((image: unknown): image is string => typeof image === "string")
    : undefined;
  return {
    id,
    name,
    occupancy,
    bed,
    size,
    amenities: Array.isArray(amenities) ? amenities : [],
    rate,
    image: typeof b.image === "string" ? b.image : undefined,
    images,
    image_url: typeof b.image_url === "string" ? b.image_url : undefined,
  };
}

function mapProperty(b: BackendProperty, rooms: FrontRoom[]): FrontProperty {
  const id = String(b.id ?? b._id ?? "");
  const title = getPropertyDisplayName(b.hotel_name, b.title, b.name, "Untitled");
  const city = b.city ?? "";
  const state = b.state ?? "";
  const address = b.address ?? "";
  const type = normalizePropertyType(b.property_type) ?? "Hotel";
  const rating = Number(b.avg_rating ?? 0) || 0;
  const reviews = Number(b.total_reviews ?? 0) || 0;
  const price = rooms.length ? Math.min(...rooms.map((r) => r.rate)) : 0;
  const capacity = Math.max(1, ...rooms.map((r) => r.occupancy || 1));
  const beds = rooms.length;
  const baths = 1;
  const host = getPropertyDisplayName(b.hotel_name, b.title, b.name);
  const images = Array.isArray(b.images) ? b.images : b.images ? [b.images] : [];
  const description = b.description ?? "";
  const amenities = b.amenities ?? [];
  const facilities = [{ group: "Amenities", items: Array.isArray(amenities) ? amenities : [] }];
  const coords = { x: 0, y: 0 };

  const hotel_name = b.hotel_name ?? title;
  const avg_rating = rating;
  const total_reviews = reviews;
  const price_per_night = price;

  return {
    id,
    title,
    city,
    state,
    address,
    type,
    rating,
    reviews,
    hotel_name,
    avg_rating,
    total_reviews,
    price_per_night,
    price,
    capacity,
    beds,
    baths,
    host,
    images,
    description,
    amenities: Array.isArray(amenities) ? amenities : [],
    facilities,
    rooms,
    coords,
  };
}

export async function fetchRoomsForProperty(propertyId: string) {
  try {
    const res = await fetch(`${API_BASE}/api/v1/properties/${propertyId}/rooms`);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data.map(mapRoom) : [];
  } catch (err) {
    console.error("fetchRoomsForProperty error:", err);
    return [];
  }
}

export type RoomUnavailablePeriod = {
  check_in_date: string;
  check_out_date: string;
};

function isRoomUnavailablePeriod(period: unknown): period is RoomUnavailablePeriod {
  if (typeof period !== "object" || period === null) return false;
  if (
    !("check_in_date" in period) ||
    typeof period.check_in_date !== "string" ||
    !("check_out_date" in period) ||
    typeof period.check_out_date !== "string"
  ) {
    return false;
  }

  const isDateOnly = (value: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  return (
    isDateOnly(period.check_in_date) &&
    isDateOnly(period.check_out_date) &&
    period.check_in_date <= period.check_out_date
  );
}

export async function fetchRoomUnavailableDates(roomId: string): Promise<RoomUnavailablePeriod[]> {
  const { data } = await api.get<unknown>(`/rooms/${encodeURIComponent(roomId)}/unavailable-dates`);
  const periods =
    typeof data === "object" && data !== null && "unavailable_periods" in data
      ? data.unavailable_periods
      : undefined;
  if (!Array.isArray(periods) || !periods.every(isRoomUnavailablePeriod)) {
    throw new Error("The room availability endpoint returned an invalid response.");
  }

  return periods;
}

export async function fetchProperties() {
  try {
    const res = await fetch(`${API_BASE}/api/v1/properties`);
    if (!res.ok) return [];
    const data = await res.json();
    if (!Array.isArray(data)) return [];

    const out = await Promise.all(
      data.map(async (p: any) => {
        try {
          const rooms = await fetchRoomsForProperty(String(p.id ?? p._id ?? ""));
          return mapProperty(p, rooms);
        } catch (e) {
          return mapProperty(p, []);
        }
      }),
    );
    return out;
  } catch (err) {
    console.error("fetchProperties error:", err);
    return [];
  }
}

export async function fetchProperty(propertyId: string) {
  try {
    const res = await fetch(`${API_BASE}/api/v1/properties/${propertyId}`);
    if (!res.ok) return properties.find((p) => p.id === propertyId) ?? null;
    const p = await res.json();
    const rooms = await fetchRoomsForProperty(propertyId);
    return mapProperty(p, rooms);
  } catch (err) {
    console.error("fetchProperty error:", err);
    return properties.find((p) => p.id === propertyId) ?? null;
  }
}

export async function fetchPublicRooms(opts?: { city?: string; limit?: number }) {
  const city = opts?.city ? String(opts.city).toLowerCase() : undefined;
  const limit = Math.min(opts?.limit ?? 8, 100);
  try {
    const qs = new URLSearchParams();
    if (city) qs.set("city", city);
    if (limit) qs.set("limit", String(limit));
    const path = `/api/v1/rooms/public`;
    const key = getCacheKey(path, qs);

    const cached = cache.get(key);
    if (cached && Date.now() - cached.ts < CACHE_TTL) {
      (async () => {
        try {
          const r = await fetch(`${API_BASE}${path}?${qs.toString()}`);
          if (r.ok) {
            const d = await r.json();
            cache.set(key, { ts: Date.now(), data: d });
          }
        } catch (e) {
          /* ignore */
        }
      })();
      const data = cached.data;
      if (!Array.isArray(data)) return [];
      return data;
    }

    const res = await fetch(`${API_BASE}${path}?${qs.toString()}`);
    if (!res.ok) return [];
    const data = await res.json();
    if (!Array.isArray(data)) return [];
    cache.set(key, { ts: Date.now(), data });
    return data;
  } catch (err) {
    console.error("fetchPublicRooms error:", err);
    return [];
  }
}

function mapPublicRoomsToProperties(data: any[]): FrontProperty[] {
  return data.map((r: any) => {
    const roomRate = Math.round(r.price_per_night ?? 0);
    const images = Array.isArray(r.images) ? r.images : r.images ? [r.images] : [];
    const rooms = [
      {
        id: String(r.id ?? ""),
        name: r.title ?? r.hotel_name ?? "",
        occupancy: r.occupancy ?? 2,
        bed: r.bed ?? "",
        size: r.size ?? 0,
        amenities: r.amenities ?? [],
        rate: roomRate,
      },
    ];

    return {
      id: String(r.property_id ?? ""),
      title: r.title ?? r.hotel_name ?? "",
      city: r.city ?? "",
      state: r.state ?? "",
      address: r.address ?? "",
      type: normalizePropertyType(r.property_type) ?? "Hotel",
      rating: Number(r.avg_rating ?? 0) || 0,
      reviews: Number(r.total_reviews ?? 0) || 0,
      price: roomRate,
      capacity: rooms[0].occupancy ?? 1,
      beds: 1,
      baths: 1,
      host: r.hotel_name ?? "",
      images,
      description: r.description ?? "",
      amenities: r.amenities ?? [],
      facilities: [{ group: "Amenities", items: Array.isArray(r.amenities) ? r.amenities : [] }],
      rooms,
      coords: { x: 0, y: 0 },
    };
  });
}

export async function searchRooms(filters?: {
  city?: string;
  min_price?: number;
  max_price?: number;
  property_type?: string;
  limit?: number;
}) {
  try {
    const qs = new URLSearchParams();
    if (filters?.city) qs.set("city", filters.city);
    if (filters?.min_price != null) qs.set("min_price", String(filters.min_price));
    if (filters?.max_price != null) qs.set("max_price", String(filters.max_price));
    if (filters?.property_type) qs.set("property_type", filters.property_type);
    const limit = Math.min(filters?.limit ?? 12, 100);
    qs.set("limit", String(limit));

    const path = `/api/v1/rooms/search`;
    const key = getCacheKey(path, qs);

    const cached = cache.get(key);
    if (cached && Date.now() - cached.ts < CACHE_TTL) {
      (async () => {
        try {
          const r = await fetch(`${API_BASE}${path}?${qs.toString()}`);
          if (r.ok) {
            const d = await r.json();
            cache.set(key, { ts: Date.now(), data: d });
          }
        } catch (e) {
          /* ignore */
        }
      })();
      const data = cached.data;
      if (!Array.isArray(data)) return [];
      return mapPublicRoomsToProperties(data);
    }

    const res = await fetch(`${API_BASE}${path}?${qs.toString()}`);
    if (!res.ok) return [];
    const data = await res.json();
    if (!Array.isArray(data)) return [];
    cache.set(key, { ts: Date.now(), data });

    return mapPublicRoomsToProperties(data);
  } catch (err) {
    console.error("searchRooms error:", err);
    return [];
  }
}

export async function fetchFeaturedStays(limit = 4) {
  return searchRooms({ limit });
}

export async function fetchTrendingInLagos(limit = 6) {
  const rooms = await fetchPublicRooms({ limit: 100 });
  return mapPublicRoomsToProperties(rooms)
    .filter((property) => `${property.city} ${property.state}`.toLowerCase().includes("lagos"))
    .slice(0, limit);
}

// ==========================================
// AUTHENTICATION & AXIOS CLIENT INTEGRATION
// ==========================================

export const api = axios.create({
  baseURL: `${API_BASE}/api/v1`,
  headers: {
    "Content-Type": "application/json",
  },
});

export const SESSION_EXPIRED_EVENT = "spaces:session-expired";

type TokenResponse = {
  access_token: string;
  refresh_token: string;
  token_type: string;
};

type RetriableRequestConfig = InternalAxiosRequestConfig & {
  _retry?: boolean;
};

let refreshPromise: Promise<string> | null = null;

function getStoredAccessToken() {
  return localStorage.getItem("access_token") || localStorage.getItem("token");
}

function setStoredAccessToken(token: string) {
  localStorage.setItem("access_token", token);
  localStorage.setItem("token", token);
}

function clearStoredTokens() {
  localStorage.removeItem("access_token");
  localStorage.removeItem("token");
  localStorage.removeItem("refresh_token");
  localStorage.removeItem("spaces_access_token");
  localStorage.removeItem("spaces_refresh_token");
}

function isAuthEndpoint(url?: string) {
  return (
    /^\/?api\/v1\/auth\/(login|refresh)(?:[/?#]|$)/.test(url ?? "") ||
    /^\/?auth\/(login|refresh)(?:[/?#]|$)/.test(url ?? "")
  );
}

api.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    if (config.url) {
      config.url = config.url.replace(/^\/?api\/v1(?=\/|$)/, "");
    }

    const token = getStoredAccessToken();
    if (token && config.headers && !isAuthEndpoint(config.url)) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error: AxiosError) => Promise.reject(error),
);

api.interceptors.response.use(
  (response: AxiosResponse) => response,
  async (error: AxiosError) => {
    const config = error.config as RetriableRequestConfig | undefined;
    if (error.response?.status !== 401 || !config || isAuthEndpoint(config.url)) {
      return Promise.reject(error);
    }

    if (config._retry) {
      return Promise.reject(error);
    }
    config._retry = true;

    const currentAccessToken = getStoredAccessToken();
    const sentAuthorization = config.headers?.Authorization;
    const sentAccessToken =
      typeof sentAuthorization === "string" ? sentAuthorization.replace(/^Bearer\s+/i, "") : null;

    if (currentAccessToken && sentAccessToken && currentAccessToken !== sentAccessToken) {
      config.headers.Authorization = `Bearer ${currentAccessToken}`;
      return api.request(config as AxiosRequestConfig);
    }

    const refreshToken =
      localStorage.getItem("refresh_token") || localStorage.getItem("spaces_refresh_token");
    if (!refreshToken) {
      return Promise.reject(error);
    }

    if (!refreshPromise) {
      const refreshUrl = `${API_BASE}/api/v1/auth/refresh?refresh_token=${encodeURIComponent(refreshToken)}`;
      refreshPromise = axios
        .post<TokenResponse>(refreshUrl)
        .then(({ data }) => {
          if (!data?.access_token || !data?.refresh_token) {
            throw new Error("The refresh endpoint returned an invalid token response.");
          }

          setStoredAccessToken(data.access_token);
          localStorage.setItem("refresh_token", data.refresh_token);
          return data.access_token;
        })
        .catch((refreshError: unknown) => {
          const status = axios.isAxiosError(refreshError)
            ? refreshError.response?.status
            : undefined;
          if (status === 401 || status === 403) {
            clearStoredTokens();
            if (typeof window !== "undefined") {
              window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
            }
          }
          throw refreshError;
        })
        .finally(() => {
          refreshPromise = null;
        });
    }

    try {
      const accessToken = await refreshPromise;
      config.headers.Authorization = `Bearer ${accessToken}`;
      return api.request(config as AxiosRequestConfig);
    } catch (refreshError) {
      return Promise.reject(refreshError);
    }
  },
);

// ==========================================
// REVIEWS & BOOKINGS API HELPERS
// ==========================================

export async function fetchPropertyReviews(propertyId: string) {
  try {
    const res = await api.get(`/reviews/property/${propertyId}`);
    return Array.isArray(res.data) ? res.data : (res.data?.data ?? []);
  } catch (err) {
    console.error("fetchPropertyReviews error:", err);
    return [];
  }
}

export async function submitPropertyReview(payload: {
  property_id: string;
  rating: number;
  comment: string;
}) {
  const res = await api.post("/reviews/", payload);
  return res.data;
}

type BookingReservationResponse = {
  id: string;
  spc_code?: string | null;
  receipt_code?: string | null;
  num_nights?: number | null;
  total_price?: number | null;
};

export async function createBookingReservation(payload: {
  room_id: string;
  property_id: string;
  check_in_date: string;
  check_out_date: string;
  num_guests: number;
  special_requests: string;
  total_price: number;
}) {
  const res = await api.post<BookingReservationResponse>("/bookings/", payload);
  return res.data;
}

export async function fetchMyBookings(): Promise<Record<string, unknown>[]> {
  const res = await api.get<unknown>("/bookings/mine");
  const data = res.data;
  const bookings = Array.isArray(data)
    ? data
    : data && typeof data === "object" && "data" in data && Array.isArray(data.data)
      ? data.data
      : data && typeof data === "object" && "bookings" in data && Array.isArray(data.bookings)
        ? data.bookings
        : null;

  if (!bookings || !bookings.every((booking) => booking && typeof booking === "object")) {
    throw new Error("The bookings endpoint returned an invalid response.");
  }

  return bookings as Record<string, unknown>[];
}

export type WalletBalance = {
  balance: number;
  currency: string;
};

export interface WalletTransaction {
  id: string;
  booking_id: string | null;
  transaction_type: "credit" | "debit" | "refund" | string;
  status: "success" | "pending" | "failed" | string;
  amount: number;
  balance_before: number;
  balance_after: number;
  reference: string;
  description: string;
  created_at: string;
}

function unwrapApiData(value: unknown): unknown {
  if (value && typeof value === "object" && !Array.isArray(value) && "data" in value) {
    return value.data;
  }
  return value;
}

function walletNumber(record: Record<string, unknown>, key: string) {
  const value = record[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Wallet response has an invalid ${key}.`);
  }
  return value;
}

function walletString(record: Record<string, unknown>, key: string) {
  const value = record[key];
  if (typeof value !== "string") {
    throw new Error(`Wallet response has an invalid ${key}.`);
  }
  return value;
}

export async function getWalletBalance(): Promise<WalletBalance> {
  const res = await api.get<unknown>("/payments/wallet/balance");
  const data = unwrapApiData(res.data);
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("The wallet balance endpoint returned an invalid response.");
  }

  const record = data as Record<string, unknown>;
  const currency = walletString(record, "currency");
  if (!currency.trim()) throw new Error("The wallet balance response has no currency.");
  return { balance: walletNumber(record, "balance"), currency };
}

function parseWalletTransaction(transaction: unknown, index = 0): WalletTransaction {
  if (!transaction || typeof transaction !== "object" || Array.isArray(transaction)) {
    throw new Error(`Wallet transaction ${index} is invalid.`);
  }

  const record = transaction as Record<string, unknown>;
  const id = record["id"];
  const bookingId = record["booking_id"];
  if (typeof id !== "string" && typeof id !== "number") {
    throw new Error(`Wallet transaction ${index} has an invalid id.`);
  }
  if (bookingId !== null && typeof bookingId !== "string" && typeof bookingId !== "number") {
    throw new Error(`Wallet transaction ${index} has an invalid booking_id.`);
  }

  return {
    id: String(id),
    booking_id: bookingId === null ? null : String(bookingId),
    transaction_type: walletString(record, "transaction_type"),
    status: walletString(record, "status"),
    amount: walletNumber(record, "amount"),
    balance_before: walletNumber(record, "balance_before"),
    balance_after: walletNumber(record, "balance_after"),
    reference: walletString(record, "reference"),
    description: walletString(record, "description"),
    created_at: walletString(record, "created_at"),
  };
}

export async function getWalletTransactions(): Promise<WalletTransaction[]> {
  const res = await api.get<unknown>("/payments/wallet/transactions");
  let data = unwrapApiData(res.data);
  if (data && typeof data === "object" && !Array.isArray(data) && "transactions" in data) {
    data = data.transactions;
  }
  if (!Array.isArray(data)) {
    throw new Error("The wallet transactions endpoint returned an invalid response.");
  }

  return data.map(parseWalletTransaction);
}

export async function fundWallet(payload: {
  amount: number;
  currency: string;
  reference: string;
}): Promise<WalletTransaction> {
  try {
    const res = await api.post<unknown>("/payments/wallet/fund", payload);
    return parseWalletTransaction(unwrapApiData(res.data));
  } catch (error) {
    throw new Error(walletRequestErrorMessage(error, "Could not fund your wallet."));
  }
}

export async function payWithWallet(payload: { booking_id: string }): Promise<WalletTransaction> {
  try {
    const res = await api.post<unknown>("/payments/wallet/pay", payload);
    return parseWalletTransaction(unwrapApiData(res.data));
  } catch (error) {
    throw new Error(walletRequestErrorMessage(error, "Could not pay with your wallet."));
  }
}

function walletRequestErrorMessage(error: unknown, fallback: string): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data;
    if (data && typeof data === "object") {
      const detail = "detail" in data ? data.detail : undefined;
      if (Array.isArray(detail)) {
        const message = detail.find(
          (item): item is { msg: string } =>
            Boolean(item) &&
            typeof item === "object" &&
            "msg" in item &&
            typeof item.msg === "string",
        )?.msg;
        if (message) return message;
      }
      if (typeof detail === "string" && detail.trim()) return detail;
      if ("message" in data && typeof data.message === "string" && data.message.trim()) {
        return data.message;
      }
    }
  }
  return error instanceof Error && error.message ? error.message : fallback;
}

export const fetchWalletBalance = getWalletBalance;
export const fetchWalletTransactions = getWalletTransactions;

export type PaymentMethod = "card" | "bank_transfer";

export type PaymentInitiationResponse = {
  booking_id: string;
  amount: number;
  currency: string | null;
  payment_method: string;
  id: string;
  status: string;
  transaction_ref: string | null;
  gateway_response: Record<string, unknown> | null;
  paid_at: string | null;
  created_at: string;
  updated_at: string;
};

export async function initiatePayment(payload: {
  booking_id: string;
  amount: number;
  currency: "NGN";
  payment_method: PaymentMethod;
  redirect_url?: string;
}) {
  const res = await api.post<PaymentInitiationResponse>("/payments/initiate", payload);
  return res.data;
}

export async function fetchMyPayments() {
  const res = await api.get<PaymentInitiationResponse[]>("/payments/mine");
  return res.data;
}

export async function fetchPayment(paymentId: string) {
  const res = await api.get<PaymentInitiationResponse>(
    `/payments/${encodeURIComponent(paymentId)}`,
  );
  return res.data;
}

export async function verifyPayment(paymentId: string, transactionId?: string | null) {
  const res = await api.post<PaymentInitiationResponse>(
    `/payments/${encodeURIComponent(paymentId)}/verify`,
    null,
    transactionId ? { params: { transaction_id: transactionId } } : undefined,
  );
  return res.data;
}

export async function cancelBookingReservation(bookingId: string) {
  const res = await api.delete(`/bookings/${encodeURIComponent(bookingId)}`);
  return res.data;
}

export default api;
