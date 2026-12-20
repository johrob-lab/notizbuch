import { h, render } from 'preact';
import { afterEach, expect, test } from 'vitest';
import { FEDER, PEN_ART, StiftBild, stiftArt, type StiftArt } from '../../src/ui/StiftBild';

const ARTEN: StiftArt[] = ['kugel', 'fineliner', 'fueller', 'textmarker', 'radierer', 'lasso'];

let host: HTMLDivElement | undefined;

function bild(p: Parameters<typeof StiftBild>[0]): SVGSVGElement {
  host = document.createElement('div');
  document.body.append(host);
  render(h(StiftBild, p), host);
  return host.querySelector('svg')!;
}

afterEach(() => {
  host?.remove();
  host = undefined;
});

test('each tool has its own picture', () => {
  const inhalte = ARTEN.map((art) => {
    const svg = bild({ art, farbe: '#1f4fa3', gewaehlt: true });
    expect(svg.classList.contains('stiftbild')).toBe(true);
    expect(svg.getAttribute('data-stift')).toBe(art);
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    return svg.innerHTML;
  });
  expect(new Set(inhalte).size).toBe(ARTEN.length);
});

test('the fountain pen has the approved nib', () => {
  const svg = bild({ art: 'fueller', farbe: '#1f4fa3' });
  const ds = [...svg.querySelectorAll('path')].map((p) => p.getAttribute('d'));
  expect(ds.filter((d) => d === FEDER)).toHaveLength(1);
  expect(FEDER).toBe(
    'M8.5,24 C7.5,21 5,17.5 5,14.5 C5,12.5 8.5,11.5 10.5,6.5 C11.5,4 12.2,2 12.5,1 L13.5,1 C13.8,2 14.5,4 15.5,6.5 C17.5,11.5 21,12.5 21,14.5 C21,17.5 18.5,21 17.5,24 Z',
  );
});

test('ring and tip follow the colour', () => {
  for (const art of ['kugel', 'fineliner', 'fueller', 'textmarker'] as const) {
    expect(bild({ art, farbe: '#1f4fa3' }).querySelector('[fill="#1f4fa3"]'), art).not.toBeNull();
  }
  for (const art of ['radierer', 'lasso'] as const) {
    expect(bild({ art, farbe: '#1f4fa3' }).querySelector('[fill="#1f4fa3"]'), art).toBeNull();
  }
});

test('a tool that is not chosen sits 10 lower', () => {
  const tief = bild({ art: 'kugel', farbe: '#000', gewaehlt: false });
  expect(tief.getAttribute('viewBox')).toBe('0 0 26 58');
  expect(tief.querySelector('g')!.getAttribute('transform')).toBe('translate(0 10)');
  const hoch = bild({ art: 'kugel', farbe: '#000', gewaehlt: true });
  expect(hoch.getAttribute('viewBox')).toBe('0 0 26 58');
  expect(hoch.querySelector('g')!.hasAttribute('transform')).toBe(false);
});

test('the small picture is never moved', () => {
  const klein = bild({ art: 'fueller', farbe: '#000', klein: true, gewaehlt: false });
  expect(klein.getAttribute('viewBox')).toBe('0 0 26 50');
  expect(klein.classList.contains('klein')).toBe(true);
  expect(klein.querySelector('g')!.hasAttribute('transform')).toBe(false);
  expect(klein.classList.contains('mit-rand')).toBe(false);
  expect(bild({ art: 'fueller', farbe: '#000', klein: true, rand: true }).classList.contains('mit-rand')).toBe(true);
});

test('the picture follows the tool in use', () => {
  expect(stiftArt('eraser', 'kugel')).toBe('radierer');
  expect(stiftArt('lasso', 'fueller')).toBe('lasso');
  expect(stiftArt('pen', 'fineliner')).toBe('fineliner');
  expect(PEN_ART.bleistift).toBe('kugel');
});
