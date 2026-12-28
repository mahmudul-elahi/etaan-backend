import { randomUUID } from 'node:crypto';
import { toFileId, toMediaId } from '@src/modules/media/media-id.js';
import 'dotenv/config';
import { ProductEditorService } from '@src/modules/catalog-admin/product-editor.service.js';
import {
  PRICE,
  startConsole,
  type StaffConsole,
} from '../helpers/staff-console.js';

// ConfigModule reads the environment when app.module is imported.
vi.hoisted(() => {
  process.env.STOREFRONT_URL = '';
});

type Call = Awaited<ReturnType<StaffConsole['signIn']>>['call'];

describe('Tools for the catalogue (e2e)', () => {
  let shop: StaffConsole;
  let admin: Call;
  let manager: Call;
  let before: () => Promise<void>;

  const slugOf = async (id: string) =>
    (await shop.prisma.product.findUniqueOrThrow({ where: { id } })).slug;

  beforeAll(async () => {
    shop = await startConsole();
    ({ call: admin } = await shop.signIn('admin'));
    ({ call: manager } = await shop.signIn('catalogManager'));
    const { prisma } = shop;
    const home = await prisma.siteSetting.findUniqueOrThrow({
      where: { key: 'home' },
    });
    before = async () => {
      await prisma.siteSetting.update({
        where: { key: 'home' },
        data: { value: home.value as object, version: home.version },
      });
      const own = { name: { contains: shop.run } };
      await prisma.collection.deleteMany({ where: own });
      await prisma.colour.deleteMany({ where: own });
      await prisma.sizeSet.deleteMany({ where: own });
      await prisma.productChange.deleteMany({
        where: { by: { contains: shop.run } },
      });
      await prisma.category.update({
        where: { path: 'men/shirts' },
        data: { frontProducts: [], frontVersion: 1 },
      });
    };
  });

  afterAll(async () => {
    await before();
    await shop.close();
  });

  it('keeps the lists of the shop', async () => {
    const { data } = await manager('get', '/admin/lists');
    expect(data.lists.map(({ kind }: { kind: string }) => kind)).toEqual([
      'colours',
      'size-sets',
      'product-types',
      'fits',
      'seasons',
      'order-tags',
      'expense-kinds',
      'return-reasons',
    ]);
    const name = `Sea ${shop.run}`;
    const entry = { name, swatch: '#336699' };
    expect((await manager('post', '/admin/lists/colours', entry)).status).toBe(
      403,
    );
    const added = await admin('post', '/admin/lists/colours', entry);
    expect(added).toMatchObject({ status: 201, data: { name } });
    expect(added.data.id).toMatch(/^sea-/);
    expect(
      await admin('post', '/admin/lists/colours', {
        ...entry,
        name: name.toUpperCase(),
      }),
    ).toMatchObject({ status: 409, error: { code: 'NAME_TAKEN' } });

    const read = async () => (await admin('get', '/admin/lists')).data.lists[0];
    const save = async (change: (items: any[]) => any[]) => {
      const { version, items } = await read();
      return admin('put', '/admin/lists/colours', {
        version,
        items: change(items).map(({ uses: _uses, ...item }) => item),
      });
    };
    const id = await shop.addProduct(5, { colours: [added.data.id] });
    const without = (items: any[]) =>
      items.filter((item) => item.id !== added.data.id);
    expect(await save(without)).toMatchObject({
      status: 409,
      error: { code: 'IN_USE' },
    });
    const hidden = await save((items) =>
      items.map((item) =>
        item.id === added.data.id
          ? { ...item, name: `Ocean ${shop.run}`, hidden: true }
          : item,
      ),
    );
    expect(hidden.status).toBe(200);
    // No choice for new products; what has it keeps it, under its new name.
    const { data: options } = await admin('get', '/admin/products/options');
    expect(
      options.colours.map(({ value }: { value: string }) => value),
    ).not.toContain(added.data.id);
    const { data: detail } = await shop.send(
      'get',
      `/catalog/products/${await slugOf(id)}`,
    );
    expect(detail.colours[0].name).toBe(`Ocean ${shop.run}`);
    await shop.prisma.product.delete({ where: { id } });
    expect((await save(without)).status).toBe(200);
  });

  it('keeps a size in its set while a product has it', async () => {
    const lists = (await admin('get', '/admin/lists')).data.lists;
    const { version, items } = lists[1];
    await shop.addProduct();
    const taken = await admin('put', '/admin/lists/size-sets', {
      version,
      items: items.map(({ uses: _uses, ...item }: any) =>
        item.id === 'men-tops'
          ? {
              ...item,
              sizes: item.sizes.filter((size: string) => size !== 'M'),
            }
          : item,
      ),
    });
    expect(taken).toMatchObject({ status: 409, error: { code: 'IN_USE' } });
    const made = await admin('post', '/admin/lists/size-sets', {
      name: `Caps ${shop.run}`,
      sizes: ['One size', '28.5'],
    });
    expect(made.status).toBe(201);
    expect(
      (await admin('post', '/admin/lists/size-sets', { name: 'X' })).status,
    ).toBe(422);
  });

  it('imports drafts line by line', async () => {
    const row = {
      name: `Imported ${shop.run}`,
      description: 'From a file.',
      categoryId: 'men/shirts',
      ageGroup: null,
      productType: 'shirt',
      fit: null,
      season: null,
      colours: ['white'],
      sizes: ['L', 'M'],
      price: 120_000,
      compareAtPrice: null,
    };
    const done = await manager('post', '/admin/products/import', {
      rows: [
        { ...row, line: 2 },
        { ...row, line: 3, colours: ['nothing'] },
        { ...row, line: 4, price: 1 },
        { ...row, line: 5 },
      ],
    });
    expect(done.data.created.map(({ line }: { line: number }) => line)).toEqual(
      [2, 5],
    );
    expect(done.data.refused).toEqual([
      { line: 3, code: 'VALIDATION_FAILED', field: 'colours' },
      { line: 4, code: 'VALIDATION_FAILED', field: 'price' },
    ]);
    const { data: draft } = await manager(
      'get',
      `/admin/products/${done.data.created[1].id}`,
    );
    expect(draft).toMatchObject({ status: 'draft', sizes: ['M', 'L'] });
    expect(draft.slug).toMatch(/-2$/);
  });

  it('saves details, barcodes and a planned day', async () => {
    const id = await shop.addProduct(3, { status: 'draft' });
    const path = `/admin/products/${id}`;
    const { data: product } = await manager('get', path);
    const { stock, ...fields } = product;
    const input = {
      ...fields,
      details: ['100% cotton'],
      care: ['Wash cold'],
      modelInfo: { sizeWorn: 'M', heightCm: 183 },
      stock: [{ colour: 'white', size: 'M', barcode: '890123' }],
      publishAt: new Date(Date.now() + 60_000).toISOString(),
    };
    delete input.seoTitle;
    const saved = await manager('patch', path, input);
    expect(saved).toMatchObject({
      status: 200,
      data: {
        status: 'draft',
        details: ['100% cotton'],
        modelInfo: { sizeWorn: 'M', heightCm: 183 },
        publishAt: input.publishAt,
      },
    });
    expect(saved.data.stock[0]).toEqual({ ...stock[0], barcode: '890123' });

    const editor = shop.app.get(ProductEditorService);
    await editor.publishDue();
    const visible = async () =>
      (await shop.send('get', `/catalog/products/${fields.slug}`)).status;
    expect(await visible()).toBe(404);
    await shop.prisma.product.update({
      where: { id },
      data: { publishAt: new Date(Date.now() - 1000) },
    });
    await editor.publishDue();
    expect(await visible()).toBe(200);
    expect((await manager('get', path)).data.publishAt).toBeNull();
  });

  it('keeps the cost to those who may see it', async () => {
    const id = await shop.addProduct();
    const path = `/admin/products/${id}`;
    expect((await manager('get', `${path}/cost`)).status).toBe(403);
    await admin('put', `${path}/cost`, { cost: 45_050 });
    expect((await admin('get', `${path}/cost`)).data).toEqual({ cost: 45_050 });
    const slug = await slugOf(id);
    const answers = await Promise.all([
      admin('get', path),
      admin('get', `/admin/products?q=${shop.run}`),
      admin('get', `/admin/audit?entity=product&entityId=${id}`),
      shop.send('get', `/catalog/products/${slug}`),
    ]);
    for (const answer of answers) {
      expect(answer.status).toBe(200);
      expect(JSON.stringify(answer.data)).not.toContain('45050');
    }
  });

  it('changes many products, and takes it back once', async () => {
    const ids = [await shop.addProduct(), await shop.addProduct()];
    const change = { kind: 'sale', percent: 20 };
    const look = await admin('post', '/admin/products/changes/preview', {
      ids: [...ids, 'prd_none'],
      change,
    });
    expect(look.data).toMatchObject({
      items: [
        {
          id: ids[0],
          was: { price: { amount: PRICE }, compareAtPrice: null },
          now: {
            price: { amount: 80_000 },
            compareAtPrice: { amount: PRICE },
          },
        },
        { id: ids[1] },
      ],
      skipped: [{ id: 'prd_none', code: 'NOT_FOUND' }],
    });
    const body = {
      ids: [...ids, 'prd_none'],
      change,
      reason: 'Eid',
      check: look.data.check,
    };
    expect(
      await admin('post', '/admin/products/changes', { ...body, check: 'x' }),
    ).toMatchObject({ status: 409, error: { code: 'CHANGED' } });
    expect(
      (await manager('post', '/admin/products/changes', body)).status,
    ).toBe(403);
    const done = await admin('post', '/admin/products/changes', body);
    expect(done.data.updated).toHaveLength(2);
    // Someone changes one of them afterwards.
    const { data: product } = await admin('get', `/admin/products/${ids[1]}`);
    const quick = await admin('patch', `/admin/products/${ids[1]}/quick`, {
      version: product.version,
      price: 70_000,
      compareAtPrice: null,
      status: 'active',
      categoryId: 'men/shirts',
    });
    expect(quick).toMatchObject({
      status: 200,
      data: { version: product.version + 1 },
    });
    const back = () =>
      admin('post', `/admin/products/changes/${done.data.id}/back`);
    expect((await back()).data).toMatchObject({
      updated: [{ id: ids[0] }],
      skipped: [{ id: ids[1], code: 'CHANGED_SINCE' }],
    });
    expect(await back()).toMatchObject({ error: { code: 'TOO_LATE' } });
    const { data: first } = await admin('get', `/admin/products/${ids[0]}`);
    expect(first).toMatchObject({ price: PRICE, compareAtPrice: null });
  });

  it('refuses a category with other sizes in the list', async () => {
    const id = await shop.addProduct();
    expect(
      await admin('patch', `/admin/products/${id}/quick`, {
        version: 1,
        price: PRICE,
        compareAtPrice: null,
        status: 'active',
        categoryId: 'women/kurtis',
      }),
    ).toMatchObject({ status: 422, error: { code: 'CATEGORY_SIZES' } });
  });

  it('puts products in front of their category', async () => {
    const id = await shop.addProduct(5, { salesRank: 9999 });
    const path = '/admin/products/arrange';
    const { data } = await manager('get', `${path}?category=men/shirts`);
    const body = {
      category: 'men/shirts',
      version: data.version,
      productIds: [id],
    };
    expect(await manager('put', path, body)).toMatchObject({
      status: 200,
      data: { version: data.version + 1, products: [{ id }] },
    });
    const { data: listed } = await shop.send(
      'get',
      '/catalog/products?category=men/shirts',
    );
    expect(listed[0].id).toBe(id);
  });

  it('shows a collection, and keeps it while the home page has it', async () => {
    const ids = [await shop.addProduct(), await shop.addProduct()].reverse();
    const made = await manager('post', '/admin/collections', {
      name: `Eid ${shop.run}`,
      active: true,
      productIds: ids,
    });
    expect(made).toMatchObject({
      status: 201,
      data: { onHome: false, version: 1 },
    });
    const { id } = made.data;
    const inShop = async (more = '') =>
      (
        await shop.send('get', `/catalog/products?collection=${id}${more}`)
      ).data.map((product: { id: string }) => product.id);
    const listed = async () =>
      (await shop.send('get', '/catalog/collections')).data.items;
    expect(await inShop()).toEqual(ids);
    expect(await inShop('&sort=relevance')).toEqual(ids);
    // Another order, and back: the activity log has names, not ids.
    for (const [version, productIds] of [[...ids].reverse(), ids].entries())
      expect(
        await manager('patch', `/admin/collections/${id}`, {
          name: `Eid ${shop.run}`,
          active: true,
          productIds,
          version: version + 1,
        }),
      ).toMatchObject({ status: 200 });
    const log = await admin(
      'get',
      `/admin/audit?entity=collection&entityId=${id}`,
    );
    const nameOf = async (each: string) =>
      (await shop.prisma.product.findUniqueOrThrow({ where: { id: each } }))
        .name;
    const names = await Promise.all(ids.map(nameOf));
    expect(log.data.items[0].changes).toEqual([
      {
        field: 'products',
        before: [...names].reverse().join(', '),
        after: names.join(', '),
      },
    ]);
    expect(await listed()).toContainEqual({ id, name: `Eid ${shop.run}` });
    const { data: home } = await admin('get', '/admin/content/home');
    const rail = {
      type: 'productRail',
      title: 'Eid',
      viewAllHref: '/c/men',
      query: { collection: id, sort: 'relevance', pageSize: 12 },
    };
    const saved = await admin('put', '/admin/content/home', {
      version: home.version,
      sections: [rail],
    });
    expect(saved.status).toBe(200);
    expect(await manager('delete', `/admin/collections/${id}`)).toMatchObject({
      status: 409,
      error: { code: 'IN_USE' },
    });
    const off = await manager('post', '/admin/items/collections/off', {
      ids: [id],
    });
    expect(off.data.done).toHaveLength(1);
    expect(await inShop()).toEqual([]);
    expect(await listed()).not.toContainEqual(expect.objectContaining({ id }));
  });

  it('bins a product and brings it back', async () => {
    const [id, ordered] = [await shop.addProduct(), await shop.addProduct()];
    await shop.order(admin, [{ skuId: `${ordered}-white-M`, qty: 1 }]);
    // Something customers can buy is for the owner and admins only.
    const refused = await manager('post', '/admin/items/products/delete', {
      ids: [id],
    });
    expect(refused.data.failed[0].code).toBe('FORBIDDEN');
    const { data } = await admin('post', '/admin/items/products/delete', {
      ids: [id, ordered],
    });
    expect(data).toMatchObject({
      done: [{ id }],
      failed: [
        { id: ordered, code: 'OPEN_ORDERS', uses: [{ kind: 'orders' }] },
      ],
    });
    expect((await admin('get', `/admin/products/${id}`)).status).toBe(404);
    const { data: bin } = await manager('get', '/admin/bin?kind=products');
    expect(bin.items[0]).toMatchObject({ kind: 'products', id });
    await manager('post', '/admin/items/products/restore', { ids: [id] });
    expect((await admin('get', `/admin/products/${id}`)).data.status).toBe(
      'active',
    );
  });

  it('lists photos with what shows them, and deletes only unused ones', async () => {
    const productId = await shop.addProduct();
    const files = await Promise.all(
      [0, 1].map(async (n) => {
        const id = randomUUID();
        await shop.prisma.mediaFile.create({
          data: {
            id,
            name: `${toMediaId(id)}.webp`,
            key: `files/${id}.webp`,
            contentType: 'image/webp',
            kind: 'IMAGE',
            size: 1,
            originalSize: 1,
            width: 10,
            height: 20,
            ...(n === 0 && {
              usages: {
                create: {
                  entityType: 'product',
                  entityId: productId,
                  field: 'photos',
                },
              },
            }),
          },
        });
        return toMediaId(id);
      }),
    );
    const { data } = await admin('get', '/admin/media?used=yes');
    expect(data.items.find(({ id }: any) => id === files[0])).toMatchObject({
      width: 10,
      uses: [{ type: 'product', id: productId }],
    });
    const { data: product } = await admin(
      'get',
      `/admin/products/${productId}`,
    );
    const { data: found } = await admin(
      'get',
      `/admin/media?q=${encodeURIComponent(product.name)}`,
    );
    expect(found.items.map(({ id }: any) => id)).toEqual([files[0]]);
    expect(await admin('delete', `/admin/media/${files[0]}`)).toMatchObject({
      status: 409,
      error: { code: 'IN_USE' },
    });
    expect((await admin('delete', `/admin/media/${files[1]}`)).status).toBe(
      204,
    );
    expect((await admin('delete', `/admin/media/${files[1]}`)).status).toBe(
      404,
    );
    await shop.prisma.mediaFile.deleteMany({
      where: { id: toFileId(files[0]!)! },
    });
  });
});
