import type {
  Section,
  Settings,
} from '../../../src/modules/content/content.schemas.js';

// The storefront content a new shop starts with, one SiteSetting row per key. The banners are the
// pictures the storefront ships (public/mock/banners) until real ones are made.

const banner = (name: string, alt: string) => ({
  desktopImage: {
    src: `/mock/banners/${name}-desktop.webp`,
    alt,
    width: 1920,
    height: 800,
  },
  mobileImage: {
    src: `/mock/banners/${name}-mobile.webp`,
    alt,
    width: 1080,
    height: 1350,
  },
});

const hero = (audience: string, alt: string): Section => ({
  type: 'heroBanner',
  ...banner(`hero-${audience}`, alt),
  href: `/c/${audience}/new`,
  title: 'New season',
  ctaLabel: 'Shop now',
});

const bestSellers = (audience: string): Section => ({
  type: 'productRail',
  title: 'Best sellers',
  query: {
    category: `${audience}/best-sellers`,
    sort: 'best_selling',
    pageSize: 12,
  },
  viewAllHref: `/c/${audience}/best-sellers`,
});

const newIn = (audience: string, label: string) => ({
  label,
  query: { category: `${audience}/new`, sort: 'newest', pageSize: 12 },
});

export const SETTINGS: Settings = {
  menu: {
    men: { saleLabel: "Men's sale", featured: true },
    women: { saleLabel: "Women's sale", featured: true },
    juniors: { saleLabel: "Juniors' sale", featured: false },
  },
  home: [
    hero('women', 'Kurti, dress and top'),
    {
      type: 'tileGrid',
      title: 'Shop by category',
      categories: [
        'men/shirts',
        'men/panjabi',
        'women/kurtis',
        'women/dresses',
        'juniors/boys',
        'juniors/girls',
      ],
    },
    {
      type: 'tabbedRail',
      title: 'New in',
      tabs: [
        newIn('men', 'Men'),
        newIn('women', 'Women'),
        newIn('juniors', 'Juniors'),
      ],
    },
    {
      type: 'promoBanner',
      ...banner('promo-sale', 'Polo, dress and jeans on sale'),
      href: '/c/women/sale',
    },
    bestSellers('women'),
  ],
  landing: {
    men: [hero('men', 'Shirt, panjabi and jeans'), bestSellers('men')],
    women: [hero('women', 'Kurti, dress and top'), bestSellers('women')],
    juniors: [
      hero('juniors', 'T-shirt, dress and trousers'),
      bestSellers('juniors'),
    ],
  },
  announcement: {
    messages: [
      'Free delivery on orders of ৳3,000 or more',
      'Easy 7-day returns',
      'Cash on delivery across Bangladesh',
    ],
  },
  delivery: {
    zones: [
      {
        id: 'inside_dhaka',
        name: 'Inside Dhaka',
        fee: 8_000,
        etaDays: { min: 1, max: 2 },
      },
      {
        id: 'outside_dhaka',
        name: 'Outside Dhaka',
        fee: 15_000,
        etaDays: { min: 3, max: 5 },
      },
    ],
    freeShippingThreshold: 300_000,
  },
  checkout: {
    codMaxAmount: 2_000_000,
    codOrdersPerPhonePerDay: 3,
    ordersPerAccountPerDay: 10,
    guestHoldMinutes: 5,
    maxHoldMinutes: 15,
  },
  // The real ones are for staff to fill in: Settings in the console.
  store: {
    name: 'Etaan',
    phone: '',
    email: '',
    address: '',
    openingHours: '',
    social: { facebook: '', instagram: '', youtube: '', tiktok: '' },
    logo: null,
    icon: null,
  },
  invoice: { bin: '', vatPercent: null },
};
