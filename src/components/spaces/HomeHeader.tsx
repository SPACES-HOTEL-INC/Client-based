import { useEffect, useState } from "react";
import { CurrencyToggle } from "@/components/spaces/CurrencyToggle";
import { useAuth } from "@/hooks/useAuth";

function getLocalGreeting() {
  const now = new Date();
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const hour = Number(
    new Intl.DateTimeFormat("en-US", {
      hour: "2-digit",
      hourCycle: "h23",
      timeZone,
    }).format(now),
  );

  if (hour >= 5 && hour < 12) return "Good morning";
  if (hour >= 12 && hour < 17) return "Good afternoon";
  return "Good evening";
}

export function HomeHeader() {
  const { user } = useAuth();
  const [timeGreeting, setTimeGreeting] = useState(getLocalGreeting);
  const isAuthenticated = Boolean(user?.email);
  const fullName =
    user?.firstName?.trim() ||
    user?.first_name?.trim() ||
    user?.fullName?.trim() ||
    user?.full_name?.trim() ||
    user?.name?.trim();
  const firstName = fullName?.split(/\s+/)[0];

  useEffect(() => {
    const updateGreeting = () => setTimeGreeting(getLocalGreeting());
    const intervalId = window.setInterval(updateGreeting, 60_000);
    document.addEventListener("visibilitychange", updateGreeting);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", updateGreeting);
    };
  }, []);

  return (
    <header className="bg-background">
      <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-2 px-4 pt-6 pb-2 sm:gap-4 sm:px-6 md:pt-8 md:pb-3">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground md:text-sm">
            {timeGreeting}
            {!isAuthenticated && ","}
          </p>
          {isAuthenticated ? (
            firstName && (
              <p className="mt-1 truncate font-display text-2xl font-bold tracking-tight md:text-4xl">
                Hello, {firstName}!
              </p>
            )
          ) : (
            <p className="mt-1 truncate font-display text-2xl font-bold tracking-tight md:text-4xl">
              Welcome!
            </p>
          )}
        </div>
        <CurrencyToggle className="shrink-0" />
      </div>
    </header>
  );
}
