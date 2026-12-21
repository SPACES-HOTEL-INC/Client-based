import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  CircleDollarSign,
  Loader2,
  RotateCcw,
  Wallet as WalletIcon,
} from "lucide-react";
import { toast } from "sonner";
import { SignInRequiredModal } from "@/components/spaces/SignInRequiredModal";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/useAuth";
import { fundWallet, type WalletTransaction } from "@/lib/api";
import { useSpaceaeon } from "@/lib/spaces-store";

const FUNDING_PRESETS = [10_000, 25_000, 50_000, 100_000];
const WALLET_DISCLOSURE =
  "Wallet funds can be used exclusively for bookings on SPACES and are non-withdrawable.";

export const Route = createFileRoute("/wallet")({
  head: () => ({
    meta: [
      { title: "Your wallet — Spaceaeon" },
      { name: "description", content: "View your total balance and wallet activity." },
    ],
  }),
  component: WalletPage,
});

function formatCurrency(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat("en-NG", {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString("en-NG")}`;
  }
}

function formatTransactionDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date unavailable";
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function transactionStyle(transaction: WalletTransaction) {
  const type = transaction.transaction_type.toLowerCase();
  if (type === "credit") {
    return {
      Icon: ArrowDownLeft,
      amountPrefix: "+",
      iconClass: "bg-emerald-100 text-emerald-700",
      amountClass: "text-emerald-700",
    };
  }
  if (type === "refund") {
    return {
      Icon: RotateCcw,
      amountPrefix: "+",
      iconClass: "bg-emerald-100 text-emerald-700",
      amountClass: "text-emerald-700",
    };
  }
  if (type === "debit" || transaction.amount < 0) {
    return {
      Icon: ArrowUpRight,
      amountPrefix: "−",
      iconClass: "bg-slate-100 text-slate-700",
      amountClass: "text-slate-900",
    };
  }
  return {
    Icon: CircleDollarSign,
    amountPrefix: "+",
    iconClass: "bg-slate-100 text-slate-600",
    amountClass: "text-foreground",
  };
}

function WalletPage() {
  const { user, loading } = useAuth();
  const { refreshWallet, wallet } = useSpaceaeon();
  const navigate = useNavigate();
  const [walletLoading, setWalletLoading] = useState(true);
  const [walletError, setWalletError] = useState("");
  const [fundingOpen, setFundingOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [amountError, setAmountError] = useState("");
  const [funding, setFunding] = useState(false);
  const currency = wallet?.currency || "NGN";
  const parsedAmount = Number(amount);

  const sortedTransactions = useMemo(
    () =>
      [...(wallet?.transactions ?? [])].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      ),
    [wallet?.transactions],
  );

  useEffect(() => {
    if (loading || !user?.email) return;
    let active = true;
    setWalletLoading(true);
    setWalletError("");

    void refreshWallet()
      .catch((error) => {
        console.error("Could not load wallet:", error);
        if (active) setWalletError("Could not load your wallet. Please try again.");
      })
      .finally(() => {
        if (active) setWalletLoading(false);
      });

    return () => {
      active = false;
    };
  }, [loading, refreshWallet, user?.email]);

  const handleRefresh = async () => {
    setWalletLoading(true);
    setWalletError("");
    try {
      await refreshWallet();
    } catch (error) {
      console.error("Could not refresh wallet:", error);
      setWalletError("Could not load your wallet. Please try again.");
    } finally {
      setWalletLoading(false);
    }
  };

  const handleFundWallet = async () => {
    if (!Number.isFinite(parsedAmount) || parsedAmount < 1) {
      setAmountError("Enter an amount of at least ₦1.");
      return;
    }

    setAmountError("");
    setFunding(true);
    try {
      await fundWallet({
        amount: parsedAmount,
        currency: "NGN",
        reference: `wal_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      });
      setFundingOpen(false);
      setAmount("");
      toast.success("Your wallet has been funded successfully.");
      setWalletLoading(true);
      setWalletError("");
      try {
        await refreshWallet();
      } catch (refreshError) {
        console.error("Wallet funded but refresh failed:", refreshError);
        setWalletError("Your wallet was funded, but the latest balance could not be loaded.");
        toast.error("Your wallet was funded, but the latest balance could not be loaded.");
      } finally {
        setWalletLoading(false);
      }
    } catch (error) {
      console.error("Could not fund wallet:", error);
      setAmountError(
        error instanceof Error ? error.message : "Could not fund your wallet. Please try again.",
      );
    } finally {
      setFunding(false);
    }
  };

  if (loading) {
    return (
      <div className="grid min-h-[50vh] place-items-center text-sm text-muted-foreground">
        Loading wallet…
      </div>
    );
  }

  if (!user?.email) {
    return (
      <SignInRequiredModal isOpen onClose={() => navigate({ to: "/profile", replace: true })} />
    );
  }

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-5 pb-24 pt-6 md:px-10 md:pt-10">
      <div className="flex items-center gap-3">
        <Link
          to="/profile"
          aria-label="Back to profile"
          className="grid size-10 place-items-center rounded-full bg-secondary text-foreground transition hover:bg-accent"
        >
          <ArrowLeft className="size-5" />
        </Link>
        <div>
          <h1 className="font-display text-2xl font-bold">Your wallet</h1>
          <p className="text-sm text-muted-foreground">A simple way to pay for your SPACES stays</p>
        </div>
      </div>

      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-emerald-950 via-emerald-900 to-teal-800 p-6 text-white shadow-lg shadow-emerald-950/10 md:p-9">
        <div className="pointer-events-none absolute -right-10 -top-20 size-64 rounded-full border-[36px] border-white/[0.06]" />
        <div className="relative flex flex-col gap-7 md:flex-row md:items-center md:justify-between">
          <div>
            <p className="flex items-center gap-2 text-sm font-medium text-emerald-100">
              <WalletIcon className="size-4" /> Available wallet balance
            </p>
            {walletLoading && !wallet ? (
              <Skeleton className="mt-4 h-10 w-48 bg-white/15" />
            ) : (
              <p className="mt-3 font-display text-4xl font-bold tracking-tight md:text-5xl">
                {wallet ? formatCurrency(wallet.balance, currency) : "—"}
              </p>
            )}
            <p className="mt-4 max-w-xl text-sm leading-relaxed text-emerald-100/90">
              {WALLET_DISCLOSURE}
            </p>
          </div>
          <Button
            type="button"
            className="relative h-12 shrink-0 rounded-xl bg-white px-6 font-semibold text-emerald-950 shadow-sm hover:bg-emerald-50"
            onClick={() => {
              setAmountError("");
              setFundingOpen(true);
            }}
          >
            <WalletIcon className="size-4" />
            Fund Wallet
          </Button>
        </div>
      </section>

      <section className="space-y-4 rounded-3xl border border-border bg-card p-5 md:p-7">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold">Transaction history</h2>
            <p className="mt-1 text-sm text-muted-foreground">Your latest wallet activity</p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="rounded-xl"
            disabled={walletLoading}
            onClick={() => void handleRefresh()}
          >
            {walletLoading && wallet ? <Loader2 className="size-4 animate-spin" /> : null}
            Refresh
          </Button>
        </div>

        {walletError ? (
          <div
            role="alert"
            className="flex flex-col items-start gap-3 rounded-2xl bg-destructive/5 p-5 sm:flex-row sm:items-center sm:justify-between"
          >
            <p className="text-sm text-destructive">{walletError}</p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="rounded-xl"
              disabled={walletLoading}
              onClick={() => void handleRefresh()}
            >
              Try again
            </Button>
          </div>
        ) : walletLoading && !wallet ? (
          <div className="space-y-3" aria-label="Loading transactions">
            {[0, 1, 2].map((item) => (
              <div key={item} className="flex items-center gap-4 border-b border-border py-4">
                <Skeleton className="size-11 rounded-2xl" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-40" />
                  <Skeleton className="h-3 w-56 max-w-full" />
                </div>
                <Skeleton className="h-5 w-20" />
              </div>
            ))}
          </div>
        ) : sortedTransactions.length === 0 ? (
          <div className="rounded-2xl bg-muted/40 px-5 py-10 text-center">
            <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-background text-muted-foreground shadow-sm">
              <WalletIcon className="size-5" />
            </span>
            <h3 className="mt-4 font-semibold">No transactions yet</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Your wallet activity will appear here.
            </p>
          </div>
        ) : (
          <ol className="divide-y divide-border">
            {sortedTransactions.map((transaction) => {
              const { Icon, amountPrefix, iconClass, amountClass } = transactionStyle(transaction);
              const status = transaction.status.toLowerCase();
              const statusClass =
                status === "success"
                  ? "bg-emerald-100 text-emerald-800"
                  : status === "pending"
                    ? "bg-amber-100 text-amber-800"
                    : status === "failed"
                      ? "bg-rose-100 text-rose-800"
                      : "bg-muted text-muted-foreground";
              return (
                <li
                  key={transaction.id}
                  className="flex items-center gap-3 py-4 first:pt-2 last:pb-2 sm:gap-4"
                >
                  <span
                    className={`grid size-11 shrink-0 place-items-center rounded-2xl ${iconClass}`}
                  >
                    <Icon className="size-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">
                      {transaction.description || "Wallet transaction"}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                      <time dateTime={transaction.created_at}>
                        {formatTransactionDate(transaction.created_at)}
                      </time>
                      {transaction.reference && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="max-w-40 truncate">Ref: {transaction.reference}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className={`text-sm font-bold ${amountClass}`}>
                      {amountPrefix}
                      {formatCurrency(Math.abs(transaction.amount), currency)}
                    </p>
                    <span
                      className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ${statusClass}`}
                    >
                      {transaction.status}
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <Dialog
        open={fundingOpen}
        onOpenChange={(open) => {
          if (!funding) setFundingOpen(open);
        }}
      >
        <DialogContent className="max-w-md rounded-3xl p-6 sm:p-7">
          <DialogHeader className="text-left">
            <DialogTitle className="font-display text-xl">Fund your wallet</DialogTitle>
            <DialogDescription>Add funds to make booking your next stay easier.</DialogDescription>
          </DialogHeader>

          <div className="space-y-5">
            <div className="space-y-2">
              <label htmlFor="wallet-fund-amount" className="text-sm font-medium">
                Amount
              </label>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm font-medium text-muted-foreground">
                  ₦
                </span>
                <Input
                  id="wallet-fund-amount"
                  type="number"
                  inputMode="decimal"
                  min="1"
                  step="1"
                  placeholder="Enter amount"
                  value={amount}
                  aria-invalid={Boolean(amountError)}
                  aria-describedby={amountError ? "wallet-fund-error" : undefined}
                  className="h-12 rounded-xl pl-8 text-base"
                  onChange={(event) => {
                    setAmount(event.target.value);
                    setAmountError("");
                  }}
                  autoFocus
                />
              </div>
              {amountError && (
                <p id="wallet-fund-error" role="alert" className="text-sm text-destructive">
                  {amountError}
                </p>
              )}
              {Number.isFinite(parsedAmount) && parsedAmount >= 1 && (
                <p className="text-xs text-muted-foreground" aria-live="polite">
                  Amount to add: {formatCurrency(parsedAmount, "NGN")}
                </p>
              )}
            </div>

            <div>
              <p className="mb-2 text-xs font-medium text-muted-foreground">Quick add</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {FUNDING_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={`rounded-xl border px-2 py-2.5 text-xs font-semibold transition hover:border-primary hover:bg-primary/5 ${
                      parsedAmount === preset
                        ? "border-primary bg-primary/5 text-primary"
                        : "border-border bg-background text-foreground"
                    }`}
                    onClick={() => {
                      setAmount(String(preset));
                      setAmountError("");
                    }}
                  >
                    {formatCurrency(preset, "NGN")}
                  </button>
                ))}
              </div>
            </div>

            <p className="rounded-xl bg-muted/60 p-3 text-xs leading-relaxed text-muted-foreground">
              {WALLET_DISCLOSURE}
            </p>

            <Button
              type="button"
              className="h-11 w-full rounded-xl"
              disabled={funding}
              onClick={() => void handleFundWallet()}
            >
              {funding && <Loader2 className="size-4 animate-spin" />}
              {funding ? "Funding wallet…" : "Continue"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </main>
  );
}
