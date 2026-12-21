import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useLocation,
  useNavigate,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { SpaceaeonProvider } from "@/lib/spaces-store";
import { AuthProvider, useAuth } from "@/hooks/useAuth";
import { Splash } from "@/components/spaces/Splash";
import { BottomNav } from "@/components/spaces/BottomNav";
import { Toaster } from "@/components/ui/sonner";
import { SignInRequiredModal } from "@/components/spaces/SignInRequiredModal";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: unknown; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { title: "Spaceaeon — Elite stays, shortlets & experiences" },
      {
        name: "description",
        content:
          "Book elite hotels, apartments, shortlets, villas and event spaces across Nigeria with dual NGN and USD pricing.",
      },
      { name: "theme-color", content: "#003399" },
      { property: "og:title", content: "Spaceaeon — Elite stays, shortlets & experiences" },
      {
        property: "og:description",
        content:
          "Discover and reserve premium stays, apartments, shortlets and event spaces in seconds.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap",
      },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const location = useLocation();
  const isPaymentPage = location.pathname === "/payment";

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <SpaceaeonProvider>
          <Splash />
          <div className={isPaymentPage ? "min-h-screen" : "min-h-screen pb-24 md:pb-28"}>
            <GuestAccessGuard>
              <Outlet />
            </GuestAccessGuard>
          </div>
          <BottomNav />
          <Toaster position="top-center" richColors />
        </SpaceaeonProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

const guestAccessiblePaths = new Set([
  "/",
  "/search",
  "/login",
  "/signup",
  "/register",
  "/verify-otp",
  "/forgot-password",
  "/reset-password",
  "/legal",
]);

function GuestAccessGuard({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const isGuest = !user?.email;
  const isRestrictedPath = !guestAccessiblePaths.has(location.pathname);
  const shouldBlockGuest = isGuest && isRestrictedPath;

  useEffect(() => {
    if (loading || !shouldBlockGuest) return;
    setAuthModalOpen(true);
    void navigate({ to: "/search", replace: true });
  }, [loading, navigate, shouldBlockGuest]);

  return (
    <>
      {shouldBlockGuest ? null : children}
      <SignInRequiredModal
        isOpen={authModalOpen || (shouldBlockGuest && !loading)}
        onClose={() => {
          setAuthModalOpen(false);
          void navigate({ to: "/search", replace: true });
        }}
      />
    </>
  );
}
