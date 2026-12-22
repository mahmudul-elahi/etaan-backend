/** The console's name for an uploaded photo: its MediaFile id without dashes. */
export const toMediaId = (fileId: string) =>
  `med_${fileId.replaceAll('-', '')}`;

/** The MediaFile id behind it, or null when it isn't one. */
export function toFileId(mediaId: string): string | null {
  const hex = /^med_([0-9a-f]{32})$/.exec(mediaId)?.[1];
  return hex
    ? hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
    : null;
}
