import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ClientReviews } from '@/components/sections/ClientReviews';

const reviews = [
  {
    quote: 'خدمة واضحة ومتابعة دقيقة حتى انتهاء الملف.',
    name: 'أحمد المطيري',
    role: 'عميل',
    rating: 5,
  },
  {
    quote: 'تعامل مهني وسرية تامة.',
    name: 'Sara A.',
    role: 'Client',
    rating: 4,
  },
];

describe('ClientReviews section', () => {
  it('renders nothing when there are no approved reviews', () => {
    const html = renderToStaticMarkup(
      <ClientReviews locale="ar" heading="آراء العملاء" reviews={[]} />
    );
    expect(html).toBe('');
  });

  it('renders each quote with its name, role and star rating', () => {
    const html = renderToStaticMarkup(
      <ClientReviews locale="ar" heading="آراء العملاء" reviews={reviews} />
    );
    expect(html).toContain('خدمة واضحة ومتابعة دقيقة حتى انتهاء الملف.');
    expect(html).toContain('أحمد المطيري');
    expect(html).toContain('Sara A.');
    // 5 filled stars for the first review, 4 for the second.
    expect((html.match(/fill-gold/g) || []).length).toBe(9);
    expect(html).toContain('تقييم 5 من 5');
    expect(html).toContain('تقييم 4 من 5');
  });

  it('uses logical start-side styling so the accent mirrors in Arabic', () => {
    const html = renderToStaticMarkup(
      <ClientReviews locale="ar" heading="آراء العملاء" reviews={reviews} />
    );
    expect(html).toContain('end-5');
    expect(html).not.toContain('right-5');
  });

  it('labels a card as an example only when the entry carries the explicit flag', () => {
    const flagged = renderToStaticMarkup(
      <ClientReviews
        locale="en"
        heading="Client reviews"
        reviews={[{ quote: 'Example text.', isExample: true }]}
      />
    );
    expect(flagged).toContain('Example only');

    const unsignedReal = renderToStaticMarkup(
      <ClientReviews
        locale="en"
        heading="Client reviews"
        reviews={[{ quote: 'A documented review with no name and no rating.' }]}
      />
    );
    expect(unsignedReal).not.toContain('Example only');
  });

  it('labels the rating in the active language', () => {
    const html = renderToStaticMarkup(
      <ClientReviews locale="en" heading="Client reviews" reviews={reviews} />
    );
    expect(html).toContain('Rated 5 out of 5');
    expect(html).not.toContain('Client testimonials');
  });

  it('omits the signature block when a review has no name or role', () => {
    const html = renderToStaticMarkup(
      <ClientReviews locale="en" heading="Client reviews" reviews={[{ quote: 'Only a quote.' }]} />
    );
    expect(html).toContain('Only a quote.');
    expect(html).not.toContain('rounded-full border border-gold/35');
  });
});
