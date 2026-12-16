-- Migration 008: Add studio folder sync tables for scoped artist backups
CREATE TABLE IF NOT EXISTS studio_sync_files (
    file_id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    device_id VARCHAR(128) NOT NULL,
    device_name VARCHAR(160),
    source_folder VARCHAR(255) NOT NULL,
    relative_path VARCHAR(512) NOT NULL,
    file_name VARCHAR(255) NOT NULL,
    mime_type VARCHAR(120),
    file_size BIGINT DEFAULT 0,
    file_hash VARCHAR(64) NOT NULL,
    last_modified_ms BIGINT DEFAULT 0,
    file_url VARCHAR(2048) NOT NULL,
    storage_provider VARCHAR(30) DEFAULT 'local',
    synced_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_sync_file (user_id, device_id, source_folder, relative_path(255)),
    INDEX idx_sync_user (user_id),
    INDEX idx_sync_device (device_id),
    INDEX idx_sync_hash (file_hash),
    INDEX idx_sync_time (synced_at)
);

CREATE TABLE IF NOT EXISTS studio_sync_logs (
    log_id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    device_id VARCHAR(128) NOT NULL,
    device_name VARCHAR(160),
    source_folder VARCHAR(255),
    file_name VARCHAR(255),
    relative_path VARCHAR(512),
    file_size BIGINT DEFAULT 0,
    status VARCHAR(30) NOT NULL DEFAULT 'uploaded',
    message VARCHAR(512),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_synclog_user (user_id),
    INDEX idx_synclog_device (device_id),
    INDEX idx_synclog_status (status),
    INDEX idx_synclog_created (created_at)
);
