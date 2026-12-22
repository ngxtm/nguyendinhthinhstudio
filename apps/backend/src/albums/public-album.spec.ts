import { presentAlbumCategories } from './public-album';

type Links = Parameters<typeof presentAlbumCategories>[0];

function link(name: string, day: number, source = 'manual', depth = 0) {
  return {
    categoryId: name,
    source,
    depth,
    createdAt: new Date(Date.UTC(2026, 0, day)),
    category: { id: name, name, slug: name.toLowerCase() },
  } as unknown as Links[number];
}

describe('main category of a public album', () => {
  it('stays the first one chosen when another category is added later', () => {
    const { primaryCategory, category } = presentAlbumCategories([
      link('Beauty', 9),
      link('Wedding', 1),
    ]);
    expect(primaryCategory?.name).toBe('Wedding');
    expect(category).toEqual(primaryCategory);
  });

  it('falls back to the name when categories were chosen together', () => {
    const { primaryCategory } = presentAlbumCategories([
      link('Wedding', 1),
      link('Beauty', 1),
    ]);
    expect(primaryCategory?.name).toBe('Beauty');
  });

  it('prefers a direct choice over an older inherited parent', () => {
    const { primaryCategory, categories } = presentAlbumCategories([
      link('Studio', 1, 'parent', 1),
      link('Wedding', 5),
    ]);
    expect(primaryCategory?.name).toBe('Wedding');
    expect(categories.map(({ name }) => name)).toEqual(['Wedding', 'Studio']);
    expect(categories[0]).not.toHaveProperty('createdAt');
  });
});
