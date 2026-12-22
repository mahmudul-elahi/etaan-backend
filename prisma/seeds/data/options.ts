// What products can be, in the order the shop lists them. Products store the `code`.

interface Option {
  code: string;
  name: string;
}

export const COLOURS: (Option & { swatch: string })[] = [
  { code: 'white', swatch: '#F4F4F2', name: 'White' },
  { code: 'black', swatch: '#1C1C1C', name: 'Black' },
  { code: 'navy', swatch: '#1F2A44', name: 'Navy' },
  { code: 'grey', swatch: '#8A8D91', name: 'Grey' },
  { code: 'beige', swatch: '#D8C8A8', name: 'Beige' },
  { code: 'olive', swatch: '#6B6B3A', name: 'Olive' },
  { code: 'maroon', swatch: '#6E1F2B', name: 'Maroon' },
  { code: 'sky', swatch: '#9CC3E0', name: 'Sky blue' },
  { code: 'pink', swatch: '#E9A9B8', name: 'Pink' },
  { code: 'mustard', swatch: '#C99A2E', name: 'Mustard' },
  { code: 'teal', swatch: '#2F7A78', name: 'Teal' },
  { code: 'brown', swatch: '#6A4A35', name: 'Brown' },
];

export const FITS: Option[] = [
  { code: 'slim', name: 'Slim fit' },
  { code: 'regular', name: 'Regular fit' },
  { code: 'relaxed', name: 'Relaxed fit' },
  { code: 'oversized', name: 'Oversized fit' },
];

export const SEASONS: Option[] = [
  { code: 'summer', name: 'Summer' },
  { code: 'winter', name: 'Winter' },
  { code: 'eid', name: 'Eid' },
  { code: 'all_season', name: 'All season' },
];

export const PRODUCT_TYPES: (Option & { bottoms?: boolean })[] = [
  { code: 'shirt', name: 'Shirt' },
  { code: 't-shirt', name: 'T-shirt' },
  { code: 'polo', name: 'Polo' },
  { code: 'panjabi', name: 'Panjabi' },
  { code: 'top', name: 'Top' },
  { code: 'kurti', name: 'Kurti' },
  { code: 'dress', name: 'Dress' },
  { code: 'trousers', name: 'Trousers', bottoms: true },
  { code: 'jeans', name: 'Jeans', bottoms: true },
];
