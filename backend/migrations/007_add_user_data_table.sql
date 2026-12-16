-- Universal User-Submitted Data Records Table
CREATE TABLE IF NOT EXISTS user_data_records (
    record_id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NULL,
    data_type VARCHAR(30) NOT NULL DEFAULT 'json',
    category VARCHAR(80) DEFAULT 'general',
    title VARCHAR(255),
    text_content MEDIUMTEXT,
    json_payload MEDIUMTEXT,
    file_name VARCHAR(255),
    mime_type VARCHAR(120),
    file_size BIGINT DEFAULT 0,
    file_url VARCHAR(2048),
    storage_provider VARCHAR(30) DEFAULT 'none',
    ip_address VARCHAR(64),
    user_agent VARCHAR(512),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_udata_user (user_id),
    INDEX idx_udata_type (data_type),
    INDEX idx_udata_category (category),
    INDEX idx_udata_created (created_at)
);
