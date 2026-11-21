-- Owner: Aaron | Purpose: Create the FreshTrack database and prepare its session.

SELECT VERSION();

DROP DATABASE IF EXISTS freshtrack;
CREATE DATABASE freshtrack CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
USE freshtrack;

-- Requires the appropriate privilege; run as root.
SET GLOBAL event_scheduler = ON;
