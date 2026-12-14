import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowLeft, Wallet } from "lucide-react";
import { SignInRequiredModal } from "@/components/spaces/SignInRequiredModal";
import { useAuth } from "@/hooks/useAuth";
import { useSpaceaeon } from "@/lib/spaces-store";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/wallet")({
  head: () => ({
    meta: [
      { title: "Your wallet — Spaceaeon" },
      { name: "description", content: "View your total balance and wallet activity." },
    ],
  }),
  component: WalletPage,
});

function WalletPage() {
  const { user, loading } = useAuth();
  const { refreshWallet, wallet } = useSpaceaeon();
  const navigate = useNavigate();
  const [walletLoading, setWalletLoading] = useState(true);
  const [walletError, setWalletError] = useState("");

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
    <main className="mx-auto max-w-5xl space-y-5 px-5 pb-24 pt-6 md:px-10">
      <div className="flex items-center gap-3">
        <Link
          to="/profile"
          aria-label="Back to profile"
          className="grid size-10 place-items-center rounded-full bg-secondary text-foreground transition hover:bg-accent"
        >
          <ArrowLeft className="size-5" />
        </Link>
        <div>
          <h1 className="font-display text-2xl font-bold">Wallet</h1>
          <p className="text-sm text-muted-foreground">Your balance and recent activity</p>
        </div>
      </div>

      <section className="space-y-5 rounded-3xl bg-emerald-900 p-6 text-white md:p-8">
        <div className="flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 font-semibold">
            <Wallet className="size-5" /> Total Balance
          </h2>
        </div>
        <p className="py-2 text-center text-4xl font-extrabold">
          {walletLoading && !wallet
            ? "Loading…"
            : wallet
              ? new Intl.NumberFormat("en", {
                  style: "currency",
                  currency: wallet.currency,
                }).format(wallet.balance)
              : "—"}
        </p>
      </section>

      <section className="space-y-3 rounded-3xl border border-border bg-card p-5 md:p-6">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-display text-lg font-semibold">Wallet activity</h2>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="rounded-xl"
            disabled={walletLoading}
            onClick={() => void handleRefresh()}
          >
            Refresh
          </Button>
        </div>
        {walletError ? (
          <p role="alert" className="py-4 text-sm text-destructive">
            {walletError}
          </p>
        ) : walletLoading && !wallet ? (
          <p className="py-4 text-sm text-muted-foreground">Loading wallet activity…</p>
        ) : !wallet || wallet.transactions.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">No wallet activity yet.</p>
        ) : (
          <ol className="divide-y divide-border">
            {wallet.transactions.map((transaction) => (
              <li
                key={transaction.id}
                className="flex items-center justify-between gap-4 py-4 first:pt-2 last:pb-2"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium">{transaction.description}</p>
                  <p className="text-xs capitalize text-muted-foreground">
                    {transaction.transaction_type.replaceAll("_", " ")} · {transaction.status}
                  </p>
                  {transaction.reference && (
                    <p className="text-xs text-muted-foreground">
                      Reference: {transaction.reference}
                    </p>
                  )}
                  <time className="text-xs text-muted-foreground" dateTime={transaction.created_at}>
                    {new Intl.DateTimeFormat("en", {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }).format(new Date(transaction.created_at))}
                  </time>
                </div>
                <p className="shrink-0 text-sm font-semibold">
                  {transaction.transaction_type.toLowerCase().includes("debit") ||
                  transaction.transaction_type.toLowerCase().includes("payment") ||
                  transaction.amount < 0
                    ? "−"
                    : "+"}
                  {new Intl.NumberFormat("en", {
                    style: "currency",
                    currency: wallet.currency,
                  }).format(Math.abs(transaction.amount))}
                </p>
              </li>
            ))}
          </ol>
        )}
      </section>
    </main>
  );
}
