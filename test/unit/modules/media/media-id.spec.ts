import { toFileId, toMediaId } from '@src/modules/media/media-id.js';

describe('media ids', () => {
  it('turns a file id into a photo id and back', () => {
    const fileId = '0b7c1a52-93de-4f0a-8d1e-5a6b7c8d9e0f';
    expect(toMediaId(fileId)).toMatch(/^med_[a-z0-9]{10,40}$/);
    expect(toFileId(toMediaId(fileId))).toBe(fileId);
  });

  it.each(['seed_shirt_white_front', 'med_123', 'med_../../etc', ''])(
    'knows %j is not one',
    (id) => expect(toFileId(id)).toBeNull(),
  );
});
