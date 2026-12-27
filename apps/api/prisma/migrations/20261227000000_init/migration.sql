-- ORIGINAL initial schema. Every table uses a binary collation, because ids and tokens are case-sensitive.

-- CreateTable
CREATE TABLE `VaultLock` (
    `id` INTEGER NOT NULL DEFAULT 1,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- Seed the single lock row that every transaction takes first.
INSERT INTO `VaultLock` (`id`) VALUES (1);

-- CreateTable
CREATE TABLE `Owner` (
    `id` INTEGER NOT NULL DEFAULT 1,
    `createdAt` BIGINT NOT NULL,
    `kdf` JSON NOT NULL,
    `authHash` VARCHAR(128) NOT NULL,
    `recoveryHash` VARCHAR(128) NOT NULL,
    `wrappedVaultKey` JSON NOT NULL,
    `wrappedVaultKeyRecovery` JSON NOT NULL,
    `totpSealed` TEXT NULL,
    `totpLastStep` INTEGER NOT NULL,
    `failedAttempts` INTEGER NOT NULL,
    `lockedUntil` BIGINT NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Setup` (
    `id` INTEGER NOT NULL DEFAULT 1,
    `hash` VARCHAR(128) NOT NULL,
    `expiresAt` BIGINT NOT NULL,
    `attempts` INTEGER NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Pending` (
    `id` VARCHAR(64) NOT NULL,
    `purpose` VARCHAR(16) NOT NULL,
    `sessionId` VARCHAR(64) NULL,
    `totpSealed` TEXT NOT NULL,
    `draft` TEXT NULL,
    `attempts` INTEGER NOT NULL,
    `expiresAt` BIGINT NOT NULL,

    PRIMARY KEY (`id`),
    INDEX `Pending_expiresAt_idx` (`expiresAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Ticket` (
    `id` VARCHAR(64) NOT NULL,
    `expiresAt` BIGINT NOT NULL,
    `attempts` INTEGER NOT NULL,

    PRIMARY KEY (`id`),
    INDEX `Ticket_expiresAt_idx` (`expiresAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Session` (
    `id` VARCHAR(64) NOT NULL,
    `createdAt` BIGINT NOT NULL,
    `lastSeenAt` BIGINT NOT NULL,
    `idleExpiresAt` BIGINT NOT NULL,
    `absoluteExpiresAt` BIGINT NOT NULL,
    `stepUpUntil` BIGINT NOT NULL,
    `ip` VARCHAR(64) NOT NULL,
    `userAgent` VARCHAR(256) NOT NULL,

    PRIMARY KEY (`id`),
    INDEX `Session_idleExpiresAt_idx` (`idleExpiresAt`),
    INDEX `Session_absoluteExpiresAt_idx` (`absoluteExpiresAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Item` (
    `id` VARCHAR(64) NOT NULL,
    `revision` INTEGER NOT NULL,
    `envelope` JSON NOT NULL,
    `createdAt` BIGINT NOT NULL,
    `updatedAt` BIGINT NOT NULL,
    `deletedAt` BIGINT NULL,

    PRIMARY KEY (`id`),
    INDEX `Item_deletedAt_idx` (`deletedAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `AuditEvent` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `at` BIGINT NOT NULL,
    `type` VARCHAR(64) NOT NULL,
    `ip` VARCHAR(64) NOT NULL,
    `userAgent` VARCHAR(256) NOT NULL,
    `detail` VARCHAR(255) NULL,

    PRIMARY KEY (`id`),
    INDEX `AuditEvent_at_idx` (`at`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
