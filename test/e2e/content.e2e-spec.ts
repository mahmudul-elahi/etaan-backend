import 'dotenv/config';
import { startConsole, type StaffConsole } from '../helpers/staff-console.js';

// ConfigModule reads the environment when app.module is imported.
vi.hoisted(() => {
  process.env.STOREFRONT_URL = '';
});

describe('What staff write for the shop (e2e)', () => {
  let shop: StaffConsole;
  let editor: Awaited<ReturnType<StaffConsole['signIn']>>['call'];
  let viewer: typeof editor;
  /** The content of this database, put back at the end. */
  let before: () => Promise<void>;

  beforeAll(async () => {
    shop = await startConsole();
    ({ call: editor } = await shop.signIn('contentEditor'));
    ({ call: viewer } = await shop.signIn('viewer'));
    const { prisma } = shop;
    const settings = await prisma.siteSetting.findMany({
      where: { key: { in: ['home', 'announcement'] } },
    });
    const parts = await prisma.menuPart.findMany();
    const categories = await prisma.category.findMany({
      select: { path: true, sizeGuideId: true },
      where: { sizeGuideId: { not: null } },
    });
    before = async () => {
      for (const { key, value, version } of settings)
        await prisma.siteSetting.update({
          where: { key },
          data: { value: value as object, version },
        });
      await prisma.menuPart.deleteMany();
      await prisma.menuPart.createMany({ data: parts as object[] as never });
      await prisma.contentPage.deleteMany({
        where: { slug: { contains: shop.run } },
      });
      await prisma.sizeGuide.deleteMany({
        where: { title: { contains: shop.run } },
      });
      for (const { path, sizeGuideId } of categories)
        await prisma.category.update({
          where: { path },
          data: { sizeGuideId },
        });
    };
  });

  afterAll(async () => {
    await before();
    await shop.close();
  });

  it('saves the home page, and shows what is not hidden', async () => {
    const { data: home } = await editor('get', '/admin/content/home');
    expect(home.sections.length).toBeGreaterThan(0);
    const [first, ...rest] = home.sections;
    const saved = await editor('put', '/admin/content/home', {
      version: home.version,
      sections: [...rest, { ...first, hidden: true }],
    });
    expect(saved).toMatchObject({
      status: 200,
      data: { version: home.version + 1 },
    });
    // The same sections in the new order, with the ids they had.
    expect(saved.data.sections).toEqual([...rest, { ...first, hidden: true }]);
    const { data: seen } = await shop.send('get', '/content/home');
    expect(seen.sections).toHaveLength(rest.length);
    expect(seen.sections[0]).not.toHaveProperty('hidden');

    const old = await editor('put', '/admin/content/home', home);
    expect(old).toMatchObject({
      status: 409,
      error: { code: 'VERSION_CONFLICT' },
    });
    expect(await viewer('put', '/admin/content/home', home)).toMatchObject({
      status: 403,
    });
  });

  it('takes no picture from elsewhere and no unknown category', async () => {
    const { data: home } = await editor('get', '/admin/content/home');
    const rail = {
      type: 'productRail',
      title: 'Rail',
      viewAllHref: '/c/men',
      query: { category: 'men/nothing', sort: 'newest', pageSize: 12 },
    };
    const picture = {
      src: 'https://elsewhere.com/a.webp',
      alt: '',
      width: 1,
      height: 1,
    };
    const banner = {
      type: 'promoBanner',
      href: '/c/men',
      desktopImage: picture,
      mobileImage: picture,
    };
    for (const section of [rail, banner])
      expect(
        await editor('put', '/admin/content/home', {
          version: home.version,
          sections: [section],
        }),
      ).toMatchObject({ status: 422 });
  });

  it('adds a page that is hidden until staff show it', async () => {
    const slug = `care-${shop.run}`;
    const made = await editor('post', '/admin/content/pages', {
      title: 'Care',
      slug,
    });
    expect(made).toMatchObject({ status: 201, data: { slug, blocks: [] } });
    expect((await shop.send('get', `/content/pages/${slug}`)).status).toBe(404);

    const link = (href: string) => ({
      version: 1,
      title: 'Care',
      description: '',
      blocks: [
        {
          type: 'paragraph',
          text: [
            { text: 'See ', bold: true },
            { text: 'this', href },
          ],
        },
      ],
      faq: [],
    });
    const path = `/admin/content/pages/${slug}`;
    for (const href of [
      'javascript:alert(1)',
      'data:text/html,x',
      '//elsewhere.com',
      'http://plain.com',
    ])
      expect(await editor('put', path, link(href))).toMatchObject({
        status: 422,
      });
    const saved = await editor('put', path, link('https://etaan.example/x'));
    expect(saved).toMatchObject({ status: 200, data: { version: 2 } });
    expect(saved.data.blocks[0].anchorId).toBe('part-1');

    const shown = await editor('post', '/admin/items/pages/on', {
      ids: [slug, 'about', 'nothing'],
    });
    expect(shown.data).toMatchObject({
      done: [{ id: slug, newId: null }],
      failed: [
        { id: 'about', code: 'FIXED' },
        { id: 'nothing', code: 'NOT_FOUND' },
      ],
    });
    expect((await shop.send('get', `/content/pages/${slug}`)).status).toBe(200);
    const { data: own } = await shop.send('get', '/content/pages');
    expect(own.items).toContainEqual({ slug, title: 'Care' });

    for (const taken of [slug, 'cart', 'about'])
      expect(
        await editor('post', '/admin/content/pages', {
          title: 'X',
          slug: taken,
        }),
      ).toMatchObject({ status: 409, error: { code: 'SLUG_TAKEN' } });
  });

  it('copies, bins and brings back a page', async () => {
    const slug = `bin-${shop.run}`;
    await editor('post', '/admin/content/pages', { title: 'Bin me', slug });
    const copied = await editor('post', '/admin/items/pages/copy', {
      ids: [slug],
    });
    expect(copied.data.done).toEqual([
      { id: slug, name: 'Bin me', newId: `${slug}-copy` },
    ]);
    await editor('post', '/admin/items/pages/delete', { ids: [slug] });
    expect((await editor('get', `/admin/content/pages/${slug}`)).status).toBe(
      404,
    );
    const bin = await editor('get', '/admin/bin?q=Bin%20me');
    expect(bin.data.items[0]).toMatchObject({ kind: 'pages', name: 'Bin me' });
    // Its address was given away meanwhile.
    await editor('post', '/admin/content/pages', { title: 'Second', slug });
    const { id } = bin.data.items[0];
    const back = () =>
      editor('post', '/admin/items/pages/restore', { ids: [id] });
    expect((await back()).data.failed[0].code).toBe('SLUG_TAKEN');
    await shop.prisma.contentPage.deleteMany({ where: { title: 'Second' } });
    expect((await back()).data.done).toHaveLength(1);
    expect((await editor('get', `/admin/content/pages/${slug}`)).status).toBe(
      200,
    );
  });

  it('gives a category its own size guide', async () => {
    const [{ data: list }, product] = [
      await editor('get', '/admin/content/size-guides'),
      await shop.addProduct(),
    ];
    const made = await editor('post', '/admin/content/size-guides', {
      title: `Panjabi ${shop.run}`,
      copyOf: list.items[0].id,
      sizeSet: 'men-tops',
    });
    expect(made).toMatchObject({ status: 201, data: { categoryIds: [] } });
    const { id, sizes, measurements } = made.data;
    expect(sizes[0].cm).toEqual(measurements.map(() => 0));
    // Nothing is measured yet: the shop doesn't have it.
    // The shop only opens ids it could have as an address.
    expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect((await shop.send('get', `/catalog/size-guides/${id}`)).status).toBe(
      404,
    );
    const saved = await editor('put', `/admin/content/size-guides/${id}`, {
      ...made.data,
      sizes: [
        { code: 'M', cm: measurements.map(() => 50.5) },
        { code: 'L', cm: measurements.map(() => 0) },
      ],
      categoryIds: ['men/shirts'],
    });
    expect(saved).toMatchObject({
      status: 200,
      data: { version: 2, categoryIds: ['men/shirts'] },
    });
    const { slug } = await shop.prisma.product.findUniqueOrThrow({
      where: { id: product },
    });
    const { data: detail } = await shop.send(
      'get',
      `/catalog/products/${slug}`,
    );
    expect(detail.sizeGuideId).toBe(id);
    const { data: guide } = await shop.send(
      'get',
      `/catalog/size-guides/${id}`,
    );
    expect(guide.sizes.map(({ code }: { code: string }) => code)).toEqual([
      'M',
    ]);

    const binned = await editor('post', '/admin/items/size-guides/delete', {
      ids: [id],
    });
    expect(binned.data.failed[0]).toMatchObject({
      code: 'IN_USE',
      uses: [{ kind: 'categories', id: 'men/shirts' }],
    });
  });

  it('arranges the menu, and takes it back', async () => {
    const { data } = await editor('get', '/admin/content/menu');
    expect(data.parts.map(({ id }: { id: string }) => id)).toEqual([
      'men',
      'women',
      'juniors',
      'footer',
    ]);
    const [men] = data.parts;
    const link = (label: string, href: string, hidden = false) => ({
      label,
      href,
      hidden,
    });
    const mine = {
      ...men,
      label: 'Gents',
      top: [link('Shirts', '/c/men/shirts'), link('FAQ', '/faq', true)],
    };
    const unknown = await editor('put', '/admin/content/menu/men', {
      ...mine,
      sale: [link('Gone', '/c/men/gone')],
    });
    expect(unknown).toMatchObject({
      status: 422,
      error: { code: 'UNKNOWN_LINK' },
    });
    const saved = await editor('put', '/admin/content/menu/men', mine);
    expect(saved).toMatchObject({
      status: 200,
      data: { version: men.version + 1, hasPrevious: true, label: 'Gents' },
    });
    const { data: seen } = await shop.send('get', '/content/navigation');
    expect(seen.audiences[0]).toMatchObject({
      label: 'Gents',
      groups: [{ label: 'Shirts', href: '/c/men/shirts' }],
    });
    expect(seen.footer).toHaveLength(2);
    const back = await editor('post', '/admin/content/menu/men/back', {
      version: men.version + 1,
    });
    expect(back).toMatchObject({ status: 200, data: { label: men.label } });
    expect(
      await editor('post', '/admin/content/menu/women/back', { version: 1 }),
    ).toMatchObject({ status: 409, error: { code: 'NO_PREVIOUS' } });
  });
});
