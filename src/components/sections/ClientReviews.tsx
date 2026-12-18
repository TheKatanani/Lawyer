import React from 'react';
import { Quote, Star } from 'lucide-react';

export interface ClientReviewItem {
  quote: string;
  name?: string;
  role?: string;
  rating?: number;
  /**
   * Explicitly marked as an illustrative example rather than a documented
   * client statement. Only this flag labels a card as an example: a genuine
   * review without a name or rating is never treated as one.
   */
  isExample?: boolean;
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
          <span className="mt-4 flex items-center gap-2.5" aria-hidden="true">
            <span className="block h-px w-12 bg-gradient-to-r from-transparent to-gold/70" />
            <span className="block h-1.5 w-1.5 rotate-45 bg-gold/85" />
            <span className="block h-px w-12 bg-gradient-to-l from-transparent to-gold/70" />
          </span>
        </div>

        <ul className="mt-10 grid gap-5 sm:gap-6 md:grid-cols-2 lg:grid-cols-3">
          {reviews.map((review, index) => {
            const rating = Math.min(5, Math.max(0, Math.round(review.rating ?? 0)));
            const hasIdentity = Boolean(review.name || review.role);
            return (
              <li
                key={`${index}-${review.quote.slice(0, 12)}`}
                className="group relative flex min-h-[176px] min-w-0 flex-col overflow-hidden rounded-sm border border-border bg-canvas px-6 pb-0 pt-6 transition-all duration-300 hover:-translate-y-0.5 hover:border-gold/55 hover:shadow-[0_10px_28px_-18px_rgba(23,36,31,0.45)]"
              >
                <span
                  className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-gold/55 to-transparent"
                  aria-hidden="true"
                />
                <Quote
                  className="pointer-events-none absolute end-5 top-5 h-8 w-8 text-gold/30 rtl:-scale-x-100"
                  aria-hidden="true"
                />

                <blockquote className="mt-3 grow whitespace-pre-line break-words pe-8 text-[15.5px] leading-[1.95] text-ink">
                  {review.quote}
                </blockquote>

                <div className="mt-5 flex min-h-[58px] items-center justify-between gap-3 border-t border-border py-4">
                  <span className="flex min-w-0 items-center gap-2.5">
                    {hasIdentity && review.name && (
                      <span
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-gold/35 bg-gold/10 text-[11px] font-bold text-gold-ink"
                        aria-hidden="true"
                      >
                        {initialsOf(review.name)}
                      </span>
                    )}
                    {hasIdentity ? (
                      <span className="min-w-0 text-start">
                        {review.name && (
                          <span className="block truncate text-[13.5px] font-semibold text-ink">
                            {review.name}
                          </span>
                        )}
                        {review.role && (
                          <span className="block truncate text-[11.5px] text-muted">
                            {review.role}
                          </span>
                        )}
                      </span>
                    ) : review.isExample ? (
                      <span className="inline-flex items-center gap-1.5 rounded-sm border border-gold/45 bg-gold/[0.07] px-2.5 py-1 text-[11px] font-medium text-gold-ink">
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.7"
                          className="h-3 w-3 opacity-80"
                          aria-hidden="true"
                        >
                          <circle cx="12" cy="12" r="8.5" />
                          <path d="M8.6 12.2l2.4 2.4 4.4-4.6" />
                        </svg>
                        <span>{isAr ? 'نموذج توضيحي' : 'Example only'}</span>
                      </span>
                    ) : null}
                  </span>
                  {rating > 0 && (
                    <span
                      className="flex shrink-0 items-center gap-0.5"
                      role="img"
                      aria-label={isAr ? `تقييم ${rating} من 5` : `Rated ${rating} out of 5`}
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
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
