CREATE TABLE "AlbumTranslation" (
    "albumId" TEXT NOT NULL REFERENCES "Album"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "locale" TEXT NOT NULL CHECK ("locale" IN ('en', 'ru', 'zh-Hans', 'zh-Hant')),
    "title" TEXT,
    "description" TEXT,
    "metaTitle" TEXT,
    "metaDescription" TEXT,
    PRIMARY KEY ("albumId", "locale")
);

CREATE TABLE "CategoryTranslation" (
    "categoryId" TEXT NOT NULL REFERENCES "Category"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "locale" TEXT NOT NULL CHECK ("locale" IN ('en', 'ru', 'zh-Hans', 'zh-Hant')),
    "name" TEXT,
    "description" TEXT,
    PRIMARY KEY ("categoryId", "locale")
);

CREATE TABLE "TagTranslation" (
    "tagId" TEXT NOT NULL REFERENCES "Tag"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "locale" TEXT NOT NULL CHECK ("locale" IN ('en', 'ru', 'zh-Hans', 'zh-Hant')),
    "name" TEXT,
    "description" TEXT,
    PRIMARY KEY ("tagId", "locale")
);

CREATE TABLE "ImageTranslation" (
    "imageId" TEXT NOT NULL REFERENCES "Image"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "locale" TEXT NOT NULL CHECK ("locale" IN ('en', 'ru', 'zh-Hans', 'zh-Hant')),
    "altText" TEXT,
    PRIMARY KEY ("imageId", "locale")
);

-- The API handles public projection and admin writes. Supabase client roles
-- must not bypass either path through its public schema.
ALTER TABLE "AlbumTranslation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CategoryTranslation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TagTranslation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ImageTranslation" ENABLE ROW LEVEL SECURITY;
