import { Link, useNavigate } from "@tanstack/react-router";
import { Heart, MapPin, Star, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { normalizePropertyType, type Property } from "@/lib/data";
import { formatMoney, useSpaceaeon } from "@/lib/spaces-store";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import { SignInRequiredModal } from "@/components/spaces/SignInRequiredModal";

export function PropertyCard({ property }: { property: Property | any }) {
  const { currency, favorites, toggleFavorite } = useSpaceaeon();
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [index, setIndex] = useState(0);
  const [isImageHovered, setIsImageHovered] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [pendingAuthCheck, setPendingAuthCheck] = useState(false);

  // Support both `Property` shape and raw `room` payloads (room mapped to property-like object)
  const isRoom = property && property.price_per_night != null;
  const id = String(property?.id ?? property?.property_id ?? "");
  const images: string[] = Array.isArray(property?.images)
    ? property.images.filter(
        (image: unknown): image is string => typeof image === "string" && image.trim().length > 0,
      )
    : typeof property?.images === "string" && property.images.trim()
      ? [property.images]
      : [];
  const currentImage = images[index] ?? images[0];

  useEffect(() => {
    if (isImageHovered || images.length < 2) return;

    const intervalId = window.setInterval(() => {
      setIndex((currentIndex) => (currentIndex + 1) % images.length);
    }, 3750);

    return () => window.clearInterval(intervalId);
  }, [images.length, isImageHovered]);

  useEffect(() => {
    setIndex((currentIndex) => (images.length ? currentIndex % images.length : 0));
  }, [images.length]);

  useEffect(() => {
    if (authLoading || !pendingAuthCheck) return;
    setPendingAuthCheck(false);
    if (user?.email) {
      void navigate({ to: "/property/$id", params: { id } });
    } else {
      setAuthModalOpen(true);
    }
  }, [authLoading, id, navigate, pendingAuthCheck, user?.email]);

  const handlePropertyLinkClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (authLoading) {
      event.preventDefault();
      setPendingAuthCheck(true);
      return;
    }

    if (!user?.email) {
      event.preventDefault();
      setAuthModalOpen(true);
    }
  };
  
  // Title / Name resolution
  const displayTitle = property?.name ?? property?.title ?? property?.hotel_name ?? "";
  const hostOrLocation = property?.host ?? property?.hotel_name ?? "";
  
  // Property Type resolution
  const rawPropertyType = property?.property_type ?? property?.type;
  const propertyType =
    normalizePropertyType(rawPropertyType) ??
    (typeof rawPropertyType === "string" && rawPropertyType.trim() ? rawPropertyType.trim() : "Property");

  const city = property?.city ?? "";
  const state = property?.state ?? "";
  const price = isRoom ? Number(property.price_per_night ?? property.price ?? 0) : Number(property?.price ?? 0);
  const rating = Number(property?.avg_rating ?? property?.rating ?? 0) || 0;
  const capacity = property?.capacity ?? 1;

  const saved = favorites.includes(id);
  const propertyLink = { to: "/property/$id" as const, params: { id } };

  return (
    <>
    <article className="card-elevated group overflow-hidden">
        <div
          className="relative aspect-[4/3] overflow-hidden"
          onMouseEnter={() => setIsImageHovered(true)}
          onMouseLeave={() => setIsImageHovered(false)}
        >
          <Link
            {...propertyLink}
            onClick={handlePropertyLinkClick}
            aria-label={`View details for ${displayTitle}`}
            className="block size-full"
          >
            {currentImage ? (
              <img
                src={currentImage}
                alt={displayTitle ?? ""}
                loading="lazy"
                width={1200}
                height={800}
                className="size-full object-cover transition-transform duration-500 group-hover:scale-105"
              />
            ) : (
              <div aria-hidden="true" className="size-full bg-muted" />
            )}
          </Link>
          
          {/* Rating Badge */}
          <div className="absolute left-3 top-3 flex items-center gap-1 rounded-full bg-card/90 px-2.5 py-1 text-xs font-semibold">
            <Star className="size-3.5 fill-gold text-gold" />
            {rating}
          </div>

          {/* Property Type Badge */}
          <div className="absolute left-3 bottom-3 rounded-full bg-card/90 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-foreground backdrop-blur-sm shadow-sm">
            {propertyType}
          </div>

          {/* Favorite Button */}
          <button
            type="button"
            aria-label={saved ? "Remove from saved" : "Save property"}
            onClick={() => toggleFavorite(id)}
            className="absolute right-3 top-3 grid size-9 place-items-center rounded-full bg-card/90 transition-transform active:scale-90"
          >
            <Heart className={cn("size-4.5", saved ? "fill-destructive text-destructive" : "text-foreground")} />
          </button>

          {/* Price Badge */}
          <div
            className="absolute bottom-3 right-3 whitespace-nowrap rounded-full bg-ink/80 px-3 py-1.5 text-xs font-semibold tabular-nums text-brand-foreground"
          >
            {formatMoney(price ?? 0, currency)}
            <span className="font-normal opacity-70">/night</span>
          </div>

          {/* Image Navigation Indicators */}
          {images.length > 1 && (
            <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex gap-1.5">
              {images.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={`Photo ${i + 1}`}
                  aria-current={i === index}
                  onClick={() => setIndex(i)}
                  className={cn(
                    "h-1.5 rounded-full transition-all",
                    i === index ? "w-5 bg-card" : "w-1.5 bg-card/60",
                  )}
                />
              ))}
            </div>
          )}
        </div>

        <div className="space-y-2 p-4">
          <Link
            {...propertyLink}
            onClick={handlePropertyLinkClick}
            className="line-clamp-1 font-display text-base font-semibold hover:text-primary"
          >
            {displayTitle}
          </Link>
          
          {hostOrLocation && hostOrLocation !== displayTitle ? (
            <p className="text-sm text-muted-foreground">{hostOrLocation}</p>
          ) : null}

          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <MapPin className="size-3.5 shrink-0" />
            <span className="truncate">
              {city} {city && state ? "·" : ""} {state}
            </span>
          </p>

          <div className="flex items-center justify-between pt-1">
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Users className="size-3.5" /> Up to {capacity ?? 1}
            </span>
            <Link
              {...propertyLink}
              onClick={handlePropertyLinkClick}
              className="text-xs font-semibold text-primary"
            >
              View details
            </Link>
          </div>
        </div>
    </article>
      <SignInRequiredModal isOpen={authModalOpen} onClose={() => setAuthModalOpen(false)} />
    </>
  );
}

export function PropertyCardSkeleton() {
  return (
    <div className="card-elevated overflow-hidden">
      <div className="aspect-[4/3] animate-pulse bg-muted" />
      <div className="space-y-3 p-4">
        <div className="h-4 w-3/4 animate-pulse rounded bg-muted" />
        <div className="h-3 w-1/2 animate-pulse rounded bg-muted" />
        <div className="h-3 w-1/3 animate-pulse rounded bg-muted" />
      </div>
    </div>
  );
}