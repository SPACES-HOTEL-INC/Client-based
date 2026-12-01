import { api } from "@/lib/api";

export type BookingChatMessage = {
  id: string;
  booking_id: string;
  sender_role: "guest" | "hotel";
  sender_name: string;
  content: string;
  created_at: string;
  local_only?: boolean;
};

type MessageResult = {
  messages: BookingChatMessage[];
  source: "remote" | "local";
};

class InvalidBookingChatResponseError extends Error {}

const storageKey = (bookingId: string) => `Spaceaeon.booking-chat.${bookingId}`;
const readKey = (bookingId: string) => `${storageKey(bookingId)}.readAt`;

function getHttpStatus(error: unknown) {
  if (
    typeof error === "object" &&
    error !== null &&
    "response" in error &&
    typeof error.response === "object" &&
    error.response !== null &&
    "status" in error.response &&
    typeof error.response.status === "number"
  ) {
    return error.response.status;
  }
  return undefined;
}

function isAuthError(error: unknown) {
  const status = getHttpStatus(error);
  return status === 401 || status === 403;
}

function canUseLocalFallback(error: unknown) {
  const status = getHttpStatus(error);
  return status === undefined || status === 404 || status === 405 || status >= 500;
}

function normalizeMessage(value: unknown, bookingId: string): BookingChatMessage {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new InvalidBookingChatResponseError(
      "The booking chat service returned an invalid message.",
    );
  }

  const message = value as Record<string, unknown>;
  if (
    typeof message.id !== "string" ||
    message.booking_id !== bookingId ||
    typeof message.content !== "string" ||
    typeof message.created_at !== "string" ||
    typeof message.sender_role !== "string" ||
    !Number.isFinite(new Date(message.created_at).getTime())
  ) {
    throw new InvalidBookingChatResponseError(
      "The booking chat service returned an invalid message.",
    );
  }

  return {
    id: message.id,
    booking_id: bookingId,
    sender_role: message.sender_role === "guest" ? "guest" : "hotel",
    sender_name: typeof message.sender_name === "string" ? message.sender_name : "",
    content: message.content,
    created_at: message.created_at,
    ...(message.local_only === true ? { local_only: true } : {}),
  };
}

function readLocalMessages(bookingId: string) {
  const saved = localStorage.getItem(storageKey(bookingId));
  if (!saved) return [];

  const parsed: unknown = JSON.parse(saved);
  if (!Array.isArray(parsed)) {
    throw new Error("Saved booking chat history is invalid.");
  }

  return parsed.map((item): BookingChatMessage => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error("Saved booking chat history is invalid.");
    }

    const message = item as Record<string, unknown>;
    if (typeof message.booking_id === "string" && message.booking_id !== bookingId) {
      throw new Error("Saved chat history belongs to a different booking.");
    }

    if (typeof message.content === "string") {
      return normalizeMessage(
        {
          ...message,
          booking_id: bookingId,
          sender_role: message.sender_role ?? message.from,
          sender_name: message.sender_name ?? (message.from === "guest" ? "You" : "Hotel"),
          content: message.content,
          created_at: message.created_at ?? message.createdAt,
        },
        bookingId,
      );
    }

    if (
      typeof message.id === "string" &&
      typeof message.text === "string" &&
      typeof message.createdAt === "string"
    ) {
      return {
        id: message.id,
        booking_id: bookingId,
        sender_role: message.from === "guest" ? "guest" : "hotel",
        sender_name: message.from === "guest" ? "You" : "Hotel",
        content: message.text,
        created_at: message.createdAt,
        local_only: true,
      };
    }

    throw new Error("Saved booking chat history is invalid.");
  });
}

function saveLocalMessages(bookingId: string, messages: BookingChatMessage[]) {
  localStorage.setItem(storageKey(bookingId), JSON.stringify(messages));
}

function mergeMessages(remoteMessages: BookingChatMessage[], localMessages: BookingChatMessage[]) {
  const merged = new Map<string, BookingChatMessage>();
  for (const message of [...localMessages, ...remoteMessages]) merged.set(message.id, message);
  return [...merged.values()].sort(
    (first, second) => new Date(first.created_at).getTime() - new Date(second.created_at).getTime(),
  );
}

export const bookingChatService = {
  async getMessages(bookingId: string): Promise<MessageResult> {
    if (!bookingId.trim()) throw new Error("A booking ID is required to load chat.");

    try {
      const { data } = await api.get<unknown>(
        `/bookings/${encodeURIComponent(bookingId)}/messages`,
      );
      if (!Array.isArray(data)) {
        throw new InvalidBookingChatResponseError(
          "The booking chat service returned an invalid message list.",
        );
      }

      const remoteMessages = data.map((item) => normalizeMessage(item, bookingId));
      const localMessages = readLocalMessages(bookingId);
      const messages = mergeMessages(remoteMessages, localMessages);
      saveLocalMessages(bookingId, messages);
      return { messages, source: "remote" };
    } catch (error) {
      if (
        isAuthError(error) ||
        error instanceof InvalidBookingChatResponseError ||
        !canUseLocalFallback(error)
      ) {
        throw error;
      }

      console.warn("Booking chat is unavailable; loading device-saved messages.", error);
      return { messages: readLocalMessages(bookingId), source: "local" };
    }
  },

  async sendMessage(bookingId: string, content: string): Promise<MessageResult> {
    if (!bookingId.trim()) throw new Error("A booking ID is required to send chat messages.");
    const trimmedContent = content.trim();
    if (!trimmedContent) throw new Error("A chat message cannot be empty.");

    let message: BookingChatMessage;
    try {
      const { data } = await api.post<unknown>(
        `/bookings/${encodeURIComponent(bookingId)}/messages`,
        { content: trimmedContent },
      );
      message = normalizeMessage(data, bookingId);
    } catch (error) {
      if (
        isAuthError(error) ||
        error instanceof InvalidBookingChatResponseError ||
        !canUseLocalFallback(error)
      ) {
        throw error;
      }

      console.warn("Booking chat is unavailable; saving the message on this device.", error);
      const localMessage: BookingChatMessage = {
        id: `local-${crypto.randomUUID()}`,
        booking_id: bookingId,
        sender_role: "guest",
        sender_name: "You",
        content: trimmedContent,
        created_at: new Date().toISOString(),
        local_only: true,
      };
      const messages = mergeMessages(readLocalMessages(bookingId), [localMessage]);
      saveLocalMessages(bookingId, messages);
      return { messages, source: "local" };
    }

    try {
      const messages = mergeMessages(readLocalMessages(bookingId), [message]);
      saveLocalMessages(bookingId, messages);
      return { messages, source: "remote" };
    } catch (error) {
      console.error("Could not cache the server-saved booking chat message:", error);
      return { messages: [message], source: "remote" };
    }
  },

  getUnreadCount(bookingId: string, messages: BookingChatMessage[]) {
    const readAt = localStorage.getItem(readKey(bookingId));
    const readTime = readAt ? new Date(readAt).getTime() : 0;
    return messages.filter(
      (message) =>
        message.sender_role === "hotel" && new Date(message.created_at).getTime() > readTime,
    ).length;
  },

  markAsRead(bookingId: string) {
    localStorage.setItem(readKey(bookingId), new Date().toISOString());
  },
};
