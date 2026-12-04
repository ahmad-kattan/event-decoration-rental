/*
  Warnings:

  - You are about to drop the column `imagePath` on the `IdentityVerification` table. All the data in the column will be lost.
  - Added the required column `backImagePath` to the `IdentityVerification` table without a default value. This is not possible if the table is not empty.
  - Added the required column `frontImagePath` to the `IdentityVerification` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "IdentityVerification" DROP COLUMN "imagePath",
ADD COLUMN     "backImagePath" TEXT NOT NULL,
ADD COLUMN     "frontImagePath" TEXT NOT NULL;
