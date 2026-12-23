import {
  assertPublicFilters,
  matchesSearch,
  parseTagSlugs,
} from './gallery-filters';

describe('gallery search', () => {
  it.each([
    ['hong cute', 'Hồng Cute'],
    ['HỒNG-cute', 'Hồng Cute'],
    ['ao dai', 'Áo Dài Tết'],
    ['duong', 'Đường Nắng'],
    ['co trang', 'Tết – Trung Thu – Cổ Trang'],
    ['công chúa nàng', 'Công Chúa – Nàng Thơ'],
    ['公主', '中国公主'],
  ])('finds %s in %s', (search, title) => {
    expect(matchesSearch(search, [title])).toBe(true);
  });

  it.each([
    // Words are not split up, and a match starts at a word.
    ['co trang', 'Thời Trang Cool'],
    ['hong', 'Phong Cách'],
    ['bien', 'Hồng Cute'],
  ])('does not find %s in %s', (search, title) => {
    expect(matchesSearch(search, [title, null, undefined])).toBe(false);
  });
});

describe('gallery tags', () => {
  it('reads one tag or several, without blanks and repeats', () => {
    expect(parseTagSlugs()).toEqual([]);
    expect(parseTagSlugs('studio')).toEqual(['studio']);
    expect(parseTagSlugs(' birthday,,studio, birthday ')).toEqual([
      'birthday',
      'studio',
    ]);
  });

  it('refuses more than five tags or a very long search', () => {
    expect(() =>
      assertPublicFilters({ tag: 'a,b,c,d,e', search: 'x'.repeat(100) }),
    ).not.toThrow();
    expect(() => assertPublicFilters({ tag: 'a,b,c,d,e,f' })).toThrow();
    expect(() => assertPublicFilters({ search: 'x'.repeat(101) })).toThrow();
  });
});
