import { permissionsOf } from '@src/modules/staff/permissions.js';

describe('staff permissions', () => {
  it('gives the owner everything', () => {
    const owner = permissionsOf('owner');
    expect(owner).toHaveLength(17 * 6 + 3);
    expect(owner).toEqual(
      expect.arrayContaining(['staff.create', 'orders.settle']),
    );
  });

  it('keeps each role to its own areas', () => {
    expect(
      permissionsOf('viewer').every((code) => code.endsWith('.view')),
    ).toBe(true);
    expect(permissionsOf('viewer')).not.toContain('audit.view');
    expect(permissionsOf('orderManager')).toContain('inventory.edit');
    expect(permissionsOf('orderManager')).not.toContain('products.edit');
    expect(permissionsOf('support')).toContain('orders.notes');
    expect(permissionsOf('support')).not.toContain('orders.edit');
    expect(permissionsOf('admin')).not.toContain('staff.view');
  });

  it('gives the special rights over orders to the roles in the contract', () => {
    const extras = (role: Parameters<typeof permissionsOf>[0]) =>
      permissionsOf(role).filter((code) =>
        ['orders.notes', 'orders.settle', 'orders.cancel'].includes(code),
      );
    expect(extras('admin')).toEqual([
      'orders.notes',
      'orders.settle',
      'orders.cancel',
    ]);
    expect(extras('orderManager')).toEqual(['orders.notes']);
    expect(extras('support')).toEqual(['orders.notes']);
    for (const role of ['catalogManager', 'contentEditor', 'viewer'] as const)
      expect(extras(role)).toEqual([]);
  });
});
