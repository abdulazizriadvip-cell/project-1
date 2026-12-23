<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

$host = getenv('INVENTORY_DB_HOST') ?: '127.0.0.1';
$port = getenv('INVENTORY_DB_PORT') ?: '3306';
$name = getenv('INVENTORY_DB_NAME') ?: 'rifd_inventory';
$dbUser = getenv('INVENTORY_DB_USER');
$dbPassword = getenv('INVENTORY_DB_PASSWORD');
if (!$dbUser || strtolower($dbUser) === 'root' || !$dbPassword) {
    fwrite(STDERR, "Configure a dedicated MySQL user and non-empty password in the environment.\n");
    exit(1);
}
$pdo = new PDO(
    "mysql:host={$host};port={$port};dbname={$name};charset=utf8mb4",
    $dbUser,
    $dbPassword,
    [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_EMULATE_PREPARES => false]
);

$adminCount = (int) $pdo->query(
    "SELECT COUNT(*) FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'admin'"
)->fetchColumn();
if ($adminCount > 0) {
    fwrite(STDERR, "An administrator account already exists; no changes were made.\n");
    exit(1);
}

fwrite(STDOUT, "Administrator name: ");
$adminName = trim((string) fgets(STDIN));
fwrite(STDOUT, "Administrator email: ");
$email = filter_var(trim((string) fgets(STDIN)), FILTER_VALIDATE_EMAIL);
fwrite(STDOUT, "Administrator password (minimum 12 characters): ");
$password = rtrim((string) fgets(STDIN), "\r\n");

if ($adminName === '' || mb_strlen($adminName) > 160 || !$email || mb_strlen($password, 'UTF-8') < 12 || strlen($password) > 72) {
    fwrite(STDERR, "Invalid name, email, or password.\n");
    exit(1);
}

$statement = $pdo->prepare(
    "INSERT INTO users (role_id, name, email, password_hash)
     SELECT id, :name, :email, :password_hash FROM roles WHERE name = 'admin'"
);
$statement->execute([
    'name' => $adminName,
    'email' => $email,
    'password_hash' => password_hash($password, PASSWORD_DEFAULT),
]);
fwrite(STDOUT, "Administrator created successfully.\n");
