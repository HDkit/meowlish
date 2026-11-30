-- AlterTable
ALTER TABLE "files" ADD COLUMN     "height" INTEGER,
ADD COLUMN     "variant_widths" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
ADD COLUMN     "width" INTEGER;
