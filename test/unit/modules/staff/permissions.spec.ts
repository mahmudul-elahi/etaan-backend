import { permissionsOf } from '@src/modules/staff/permissions.js';

describe('staff permissions', () => {
  it('gives the owner everything', () => {
    const owner = permissionsOf('owner');
    expect(owner).toHaveLength(23 * 6 + 7);
    expect(owner).toEqual(
      expect.arrayContaining([
        'staff.create',
        'orders.settle',
        'customers.export',
        'customers.delete',
      ]),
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

  it('keeps refunds, costs and personal data to the owner and admins', () => {
    const others = ['catalogManager', 'orderManager', 'support'] as const;
    for (const role of [...others, 'contentEditor', 'viewer'] as const)
      for (const code of [
        'returns.approve',
        'products.cost',
        'products.approve',
        'orders.discount',
        'billing.settle',
        'customers.block',
        'customers.export',
      ] as const)
        expect(permissionsOf(role)).not.toContain(code);
    // The owner alone.
    for (const code of ['customers.export', 'customers.delete'] as const)
      expect(permissionsOf('admin')).not.toContain(code);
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
