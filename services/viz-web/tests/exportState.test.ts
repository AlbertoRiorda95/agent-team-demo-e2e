import { describe, expect, it, vi } from 'vitest';
import { fetchExport, fileNameOf } from '../src/api/history';
import { useExportState } from '../src/viewer/exportState';

const file = { blob: new Blob(['x']), fileName: 'trajectory-a-20261201.csv' };

describe('fileNameOf', () => {
  it('reads the quoted file name', () => {
    expect(fileNameOf('attachment; filename="trajectory-a-20261201.json"')).toBe('trajectory-a-20261201.json');
  });
  it('is null without a file name', () => {
    expect(fileNameOf(null)).toBeNull();
    expect(fileNameOf('attachment')).toBeNull();
  });
  it('is null for a null header', () => {
    expect(fileNameOf(null)).toBeNull();
  });
  it('is null for a header without filename="..."', () => {
    expect(fileNameOf('attachment; size=3')).toBeNull();
  });
  it('strips the path separators', () => {
    expect(fileNameOf('attachment; filename="../x/trajectory-abc.csv"')).toBe('trajectory-abc.csv');
    expect(fileNameOf('attachment; filename="..\\x\\trajectory-abc.csv"')).toBe('trajectory-abc.csv');
  });
  it('is null for an empty filename=""', () => {
    expect(fileNameOf('attachment; filename=""')).toBeNull();
  });
});

describe('fetchExport', () => {
  it('returns the blob and the name of Content-Disposition', async () => {
    const f = vi.fn(async () => new Response('a,b', { headers: { 'Content-Disposition': 'attachment; filename="trajectory-a-20261201.csv"' } }));
    const r = await fetchExport('a b', 'csv', f);
    expect(f).toHaveBeenCalledWith('/api/launches/a%20b/export?format=csv');
    expect(r.fileName).toBe('trajectory-a-20261201.csv');
    expect(r.blob.size).toBe(3);
  });
  it('turns a problem body into its detail', async () => {
    const f = async () => new Response(JSON.stringify({ detail: 'Launch not found' }), { status: 404 });
    await expect(fetchExport('a', 'json', f)).rejects.toMatchObject({ message: 'Launch not found', status: 404 });
  });
  it('reports a network error', async () => {
    const f = async () => {
      throw new TypeError('network');
    };
    await expect(fetchExport('a', 'json', f)).rejects.toMatchObject({ status: 0 });
  });
});

describe('useExportState', () => {
  it('is busy while it runs, then saves the file', async () => {
    let done!: (f: typeof file) => void;
    const get = vi.fn(() => new Promise<typeof file>(r => (done = r)));
    const save = vi.fn();
    const s = useExportState(get, save);
    const p = s.start('a', 'csv');
    expect(s.busy.csv.value).toBe(true);
    expect(s.busy.json.value).toBe(false);
    done(file);
    await p;
    expect(s.busy.csv.value).toBe(false);
    expect(save).toHaveBeenCalledWith(file);
    expect(s.error.value).toBe('');
  });
  it('shows the failure, saves nothing and can retry', async () => {
    const get = vi.fn().mockRejectedValueOnce(new Error('Launch not found')).mockResolvedValueOnce(file);
    const save = vi.fn();
    const s = useExportState(get, save);
    await s.start('a', 'json');
    expect(s.error.value).toBe('Download failed: Launch not found');
    expect(s.announcement.value).toBe('Download failed: Launch not found');
    expect(save).not.toHaveBeenCalled();
    expect(s.busy.json.value).toBe(false);
    await s.start('a', 'json');
    expect(s.error.value).toBe('');
    expect(save).toHaveBeenCalledTimes(1);
  });
});
