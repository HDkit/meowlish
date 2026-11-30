import { matchesDeclaredType } from '../../domain/content-signature';
import sharp from 'sharp';

const bytes = (...b: number[]) => Uint8Array.from(b);
const text = (s: string) => new TextEncoder().encode(s);

describe('matchesDeclaredType', () => {
	it('accepts real PNG and JPEG images', async () => {
		const img = sharp({ create: { width: 4, height: 4, channels: 3, background: '#09f' } });
		expect(matchesDeclaredType('image/png', await img.clone().png().toBuffer())).toBe(true);
		expect(matchesDeclaredType('image/jpeg', await img.clone().jpeg().toBuffer())).toBe(true);
	});

	it.each([
		['application/pdf', text('%PDF-1.7\n%âãÏÓ')],
		['video/mp4', bytes(0, 0, 0, 0x20, ...text('ftypisom'))],
		['audio/mpeg', text('ID3\x04\x00')],
		['audio/mpeg', bytes(0xff, 0xfb, 0x90, 0x64)],
	])('accepts a genuine %s', (mimeType, head) => {
		expect(matchesDeclaredType(mimeType, head)).toBe(true);
	});

	it.each([
		['an HTML page posing as a PNG', 'image/png', text('<!doctype html><script>')],
		['a PNG posing as a JPEG', 'image/jpeg', bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)],
		['a JPEG posing as a PDF', 'application/pdf', bytes(0xff, 0xd8, 0xff, 0xe0)],
		['a text file posing as an MP3', 'audio/mpeg', text('hello world')],
		['an MP3 posing as an MP4', 'video/mp4', text('ID3\x04\x00\x00\x00\x00\x00')],
		['a truncated PNG header', 'image/png', bytes(0x89, 0x50)],
		['an empty file', 'image/png', bytes()],
		['a type uploads may not declare', 'text/html', text('<html>')],
	])('rejects %s', (_name, mimeType, head) => {
		expect(matchesDeclaredType(mimeType, head)).toBe(false);
	});
});
