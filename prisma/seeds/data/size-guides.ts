/**
 * Size guides: garment measurements in centimetres per size, laid flat. Sample numbers from the
 * storefront's demo; the real ones have to come from the catalogue team before launch.
 */
interface SizeGuide {
  id: string;
  /** The sizes it is for. */
  sizeSetId: string;
  title: string;
  /** Which drawing the storefront shows. */
  diagram: 'top' | 'bottom';
  points: MeasurePoint[];
  /** Size → centimetres, one number per point. */
  sizes: Record<string, number[]>;
}

const MEASUREMENTS = {
  chest: {
    label: 'Chest width',
    howTo: 'Measure straight across from one armpit to the other.',
  },
  length: {
    label: 'Length from centre back',
    howTo:
      'Measure down the centre of the back, from the neck seam to the hem.',
  },
  shoulder: {
    label: 'Shoulder width',
    howTo: 'Measure across the back from one shoulder seam to the other.',
  },
  sleeve: {
    label: 'Sleeve length',
    howTo: 'Measure from the shoulder seam to the end of the sleeve.',
  },
  waist: {
    label: 'Waist width',
    howTo: 'Measure straight across the top of the waistband.',
  },
  hip: {
    label: 'Hip width',
    howTo: 'Measure straight across the widest part of the hips.',
  },
  inseam: {
    label: 'Inside leg',
    howTo: 'Measure the inner seam from the crotch to the hem.',
  },
  outseam: {
    label: 'Full length',
    howTo: 'Measure the outer seam from the waistband to the hem.',
  },
};

type MeasurePoint = keyof typeof MEASUREMENTS;

const GUIDES: SizeGuide[] = [
  {
    id: 'men-tops',
    sizeSetId: 'men-tops',
    title: "Men's tops",
    diagram: 'top',
    points: ['chest', 'length', 'shoulder', 'sleeve'],
    sizes: {
      S: [51, 70, 44, 62],
      M: [54, 72, 46, 63],
      L: [57, 74, 48, 64],
      XL: [60, 76, 50, 65],
      XXL: [63, 78, 52, 66],
    },
  },
  {
    id: 'men-bottoms',
    sizeSetId: 'men-bottoms',
    title: "Men's bottoms",
    diagram: 'bottom',
    points: ['waist', 'hip', 'inseam', 'outseam'],
    sizes: {
      '30': [39, 49, 80, 104],
      '32': [41.5, 51.5, 81, 105.5],
      '34': [44, 54, 82, 107],
      '36': [46.5, 56.5, 82, 107.5],
      '38': [49, 59, 83, 109],
    },
  },
  {
    id: 'women-tops',
    sizeSetId: 'women-tops',
    title: "Women's tops and dresses",
    diagram: 'top',
    points: ['chest', 'length', 'shoulder', 'sleeve'],
    sizes: {
      XS: [42, 60, 35, 56],
      S: [44, 61, 36.5, 57],
      M: [46, 62, 38, 58],
      L: [49, 64, 39.5, 59],
      XL: [52, 66, 41, 60],
    },
  },
  {
    id: 'women-bottoms',
    sizeSetId: 'women-bottoms',
    title: "Women's bottoms",
    diagram: 'bottom',
    points: ['waist', 'hip', 'inseam', 'outseam'],
    sizes: {
      '26': [34, 46, 76, 100],
      '28': [36.5, 48.5, 76, 100.5],
      '30': [39, 51, 77, 102],
      '32': [41.5, 53.5, 77, 102.5],
      '34': [44, 56, 78, 104],
    },
  },
  {
    id: 'kids-tops',
    sizeSetId: 'kids',
    title: "Kids' tops and dresses",
    diagram: 'top',
    points: ['chest', 'length', 'shoulder', 'sleeve'],
    sizes: {
      '2-3Y': [31, 40, 26, 33],
      '4-5Y': [33, 44, 28, 37],
      '6-7Y': [36, 48, 30, 42],
      '8-9Y': [39, 53, 33, 47],
      '10-11Y': [42, 58, 36, 52],
    },
  },
  {
    id: 'kids-bottoms',
    sizeSetId: 'kids',
    title: "Kids' bottoms",
    diagram: 'bottom',
    points: ['waist', 'hip', 'inseam', 'outseam'],
    sizes: {
      '2-3Y': [25, 32, 36, 52],
      '4-5Y': [26, 34, 44, 61],
      '6-7Y': [28, 37, 52, 71],
      '8-9Y': [30, 40, 60, 80],
      '10-11Y': [32, 43, 67, 89],
    },
  },
  {
    id: 'baby-tops',
    sizeSetId: 'baby',
    title: 'Baby tops and dresses',
    diagram: 'top',
    points: ['chest', 'length', 'shoulder', 'sleeve'],
    sizes: {
      '0-3M': [22, 28, 18, 20],
      '3-6M': [24, 31, 19, 22],
      '6-12M': [26, 34, 21, 25],
      '12-18M': [28, 36, 23, 28],
      '18-24M': [29.5, 38, 24.5, 31],
    },
  },
  {
    id: 'baby-bottoms',
    sizeSetId: 'baby',
    title: 'Baby bottoms',
    diagram: 'bottom',
    points: ['waist', 'hip', 'inseam', 'outseam'],
    sizes: {
      '0-3M': [19, 24, 14, 30],
      '3-6M': [20, 26, 18, 35],
      '6-12M': [21, 28, 23, 41],
      '12-18M': [22.5, 29.5, 28, 46],
      '18-24M': [24, 31, 32, 49],
    },
  },
];

/** As the SizeGuide table stores them. */
export const SIZE_GUIDES = GUIDES.map(({ points, sizes, ...guide }) => ({
  ...guide,
  measurements: points.map((point) => ({ point, ...MEASUREMENTS[point] })),
  sizes: Object.entries(sizes).map(([code, cm]) => ({ code, cm })),
}));
