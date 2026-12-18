import React from 'react';
import { Quote, Star } from 'lucide-react';

export interface ClientReviewItem {
  quote: string;
  name?: string;
  role?: string;
  rating?: number;
}

interface ClientReviewsProps {
  locale: string;
  heading: string;
  reviews: ClientReviewItem[];
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean).slice(0, 2);
  if (!parts.length) return '';
  return parts.map((part) => part[0]).join('');
}

export function ClientReviews({ locale, heading, reviews }: ClientReviewsProps) {
  const isAr = locale === 'ar';
  if (!reviews.length) return null;

  return (
    <section
      aria-labelledby="client-reviews-heading"
      className="bg-surface border-y border-border py-16 sm:py-20"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col items-center text-center">
          <h2
            id="client-reviews-heading"
            className="font-heading-ar text-3xl font-bold text-ink sm:text-4xl"
          >
            {heading}
          </h2>
          <span className="mt-4 h-px w-16 bg-gold/60" aria-hidden="true" />
        </div>

        <ul className="mt-10 grid gap-5 sm:gap-6 md:grid-cols-2 lg:grid-cols-3">
          {reviews.map((review, index) => {
            const rating = Math.min(5, Math.max(0, Math.round(review.rating ?? 0)));
            return (
              <li
                key={`${index}-${review.quote.slice(0, 12)}`}
                className="relative flex min-w-0 flex-col rounded-sm border border-border bg-canvas p-6 pt-7 shadow-xs transition-colors duration-300 hover:border-gold/50"
              >
                <span
                  className="absolute inset-y-5 start-0 w-[3px] rounded-full bg-gradient-to-b from-gold via-gold/60 to-transparent"
                  aria-hidden="true"
                />

                <div className="flex items-start justify-between gap-3">
                  <Quote
                    className="h-7 w-7 shrink-0 text-gold/70 rtl:-scale-x-100"
                    aria-hidden="true"
                  />
                  {rating > 0 && (
                    <span
                      className="flex items-center gap-0.5"
                      role="img"
                      aria-label={
                        isAr ? `تقييم ${rating} من 5` : `Rated ${rating} out of 5`
                      }
                    >
                      {Array.from({ length: 5 }).map((_, starIndex) => (
                        <Star
                          key={starIndex}
                          className={
                            starIndex < rating
                              ? 'h-3.5 w-3.5 fill-gold text-gold'
                              : 'h-3.5 w-3.5 text-border'
                          }
                          aria-hidden="true"
                        />
                      ))}
                    </span>
                  )}
                </div>

                <blockquote className="mt-4 grow text-[15px] leading-relaxed text-ink whitespace-pre-line break-words">
                  {review.quote}
                </blockquote>

                {(review.name || review.role) && (
                  <div className="mt-5 flex items-center gap-3 border-t border-border pt-4">
                    {review.name && (
                      <span
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gold/10 text-[11px] font-bold text-gold-ink"
                        aria-hidden="true"
                      >
                        {initialsOf(review.name)}
                      </span>
                    )}
                    <span className="min-w-0 text-start">
                      {review.name && (
                        <span className="block truncate text-sm font-semibold text-ink">
                          {review.name}
                        </span>
                      )}
                      {review.role && (
                        <span className="block truncate text-xs text-muted">{review.role}</span>
                      )}
                    </span>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
