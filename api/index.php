<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');

$isHttps = isset($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off';
session_set_cookie_params([
    'httponly' => true,
    'secure' => $isHttps,
    'samesite' => 'Strict',
]);
session_start();

set_exception_handler(static function (Throwable $exception): void {
    error_log((string) $exception);
    http_response_code(500);
    echo json_encode(['error' => 'حدث خطأ داخلي. يرجى المحاولة لاحقًا.'], JSON_UNESCAPED_UNICODE);
    exit;
});

function respond(array $data, int $status = 200): never
{
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function db(): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }

    $host = getenv('INVENTORY_DB_HOST') ?: '127.0.0.1';
    $port = getenv('INVENTORY_DB_PORT') ?: '3306';
    $name = getenv('INVENTORY_DB_NAME') ?: 'rifd_inventory';
    $user = getenv('INVENTORY_DB_USER');
    $password = getenv('INVENTORY_DB_PASSWORD');
    if (!$user || strtolower($user) === 'root' || !$password) {
        throw new RuntimeException('Configure a dedicated MySQL user and non-empty password.');
    }
    $pdo = new PDO(
        "mysql:host={$host};port={$port};dbname={$name};charset=utf8mb4",
        $user,
        $password,
        [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ]
    );
    return $pdo;
}

function requestBody(): array
{
    $body = json_decode((string) file_get_contents('php://input'), true);
    if (!is_array($body)) {
        respond(['error' => 'بيانات الطلب غير صالحة.'], 400);
    }
    return $body;
}

function requireUser(): array
{
    if (!isset($_SESSION['user_id'])) {
        respond(['error' => 'يلزم تسجيل الدخول.'], 401);
    }
    $statement = db()->prepare(
        'SELECT u.id, u.name, u.email, r.name AS role, r.label AS role_label
         FROM users u JOIN roles r ON r.id = u.role_id
         WHERE u.id = :id AND u.is_active = 1'
    );
    $statement->execute(['id' => $_SESSION['user_id']]);
    $user = $statement->fetch();
    if (!$user) {
        session_destroy();
        respond(['error' => 'الحساب غير متاح.'], 401);
    }
    return $user;
}

function requirePermission(array $user, string $permission): void
{
    if ($user['role'] === 'admin') {
        return;
    }
    $statement = db()->prepare(
        'SELECT 1 FROM role_permissions rp
         JOIN permissions p ON p.id = rp.permission_id
         JOIN roles r ON r.id = rp.role_id
         WHERE r.name = :role AND p.name = :permission'
    );
    $statement->execute(['role' => $user['role'], 'permission' => $permission]);
    if (!$statement->fetchColumn()) {
        respond(['error' => 'ليست لديك صلاحية لتنفيذ هذه العملية.'], 403);
    }
}

function requireCsrf(): void
{
    $provided = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
    if (!isset($_SESSION['csrf_token']) || !hash_equals($_SESSION['csrf_token'], $provided)) {
        respond(['error' => 'انتهت صلاحية الجلسة. حدّث الصفحة ثم حاول مجددًا.'], 419);
    }
}

function audit(array $user, string $action, string $entity, ?int $entityId, array $details = []): void
{
    $statement = db()->prepare(
        'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip_address)
         VALUES (:user_id, :action, :entity, :entity_id, :details, :ip)'
    );
    $statement->execute([
        'user_id' => $user['id'],
        'action' => $action,
        'entity' => $entity,
        'entity_id' => $entityId,
        'details' => $details ? json_encode($details, JSON_UNESCAPED_UNICODE) : null,
        'ip' => $_SERVER['REMOTE_ADDR'] ?? null,
    ]);
}

function cents(mixed $value, string $field): int
{
    if (!is_numeric($value) || (float) $value < 0 || (float) $value > 99999999999) {
        respond(['error' => "قيمة {$field} غير صالحة."], 422);
    }
    return (int) round((float) $value * 100);
}

function decimal(int $amount): string
{
    return number_format($amount / 100, 2, '.', '');
}

function defaultWarehouseId(): int
{
    $value = db()->query("SELECT setting_value FROM settings WHERE setting_key = 'default_warehouse_id'")->fetchColumn();
    if (!$value) {
        throw new RuntimeException('Default warehouse is not configured.');
    }
    return (int) $value;
}

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$action = $_GET['action'] ?? '';

if ($action === 'login' && $method === 'POST') {
    $body = requestBody();
    $email = filter_var(trim((string) ($body['email'] ?? '')), FILTER_VALIDATE_EMAIL);
    $password = (string) ($body['password'] ?? '');
    if (!$email || $password === '' || strlen($password) > 1024) {
        respond(['error' => 'أدخل بريدًا إلكترونيًا وكلمة مرور صالحين.'], 422);
    }
    $statement = db()->prepare(
        'SELECT u.id, u.name, u.email, u.password_hash, r.name AS role, r.label AS role_label
         FROM users u JOIN roles r ON r.id = u.role_id
         WHERE u.email = :email AND u.is_active = 1'
    );
    $statement->execute(['email' => $email]);
    $account = $statement->fetch();
    if (!$account || !password_verify($password, $account['password_hash'])) {
        respond(['error' => 'البريد الإلكتروني أو كلمة المرور غير صحيحة.'], 401);
    }
    session_regenerate_id(true);
    $_SESSION['user_id'] = (int) $account['id'];
    $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
    respond([
        'user' => ['id' => (int) $account['id'], 'name' => $account['name'], 'email' => $account['email'], 'role' => $account['role'], 'role_label' => $account['role_label']],
        'csrf_token' => $_SESSION['csrf_token'],
    ]);
}

if ($action === 'logout' && $method === 'POST') {
    requireUser();
    requireCsrf();
    $_SESSION = [];
    if (ini_get('session.use_cookies')) {
        $params = session_get_cookie_params();
        setcookie(session_name(), '', time() - 42000, $params['path'], $params['domain'], $params['secure'], $params['httponly']);
    }
    session_destroy();
    respond(['ok' => true]);
}

$user = requireUser();
if (!isset($_SESSION['csrf_token'])) {
    $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
}

if ($action === 'session' && $method === 'GET') {
    respond([
        'user' => $user,
        'csrf_token' => $_SESSION['csrf_token'],
        'currency' => db()->query("SELECT setting_value FROM settings WHERE setting_key = 'currency_code'")->fetchColumn() ?: 'SAR',
    ]);
}

if ($action === 'products' && $method === 'GET') {
    requirePermission($user, 'products.view');
    $search = trim((string) ($_GET['search'] ?? ''));
    $statement = db()->prepare(
        'SELECT p.id, p.name, p.sku, p.barcode, p.cost_price, p.selling_price, p.reorder_level,
                COALESCE(c.name, "غير مصنف") AS category,
                COALESCE(SUM(ws.quantity), 0) AS quantity
         FROM products p
         LEFT JOIN categories c ON c.id = p.category_id
         LEFT JOIN warehouse_stock ws ON ws.product_id = p.id
         WHERE p.is_active = 1 AND (:search = "" OR p.name LIKE :name_search OR p.sku LIKE :sku_search OR p.barcode LIKE :barcode_search)
         GROUP BY p.id, c.name
         ORDER BY p.name'
    );
    $statement->execute([
        'search' => $search,
        'name_search' => '%' . $search . '%',
        'sku_search' => '%' . $search . '%',
        'barcode_search' => '%' . $search . '%',
    ]);
    respond(['products' => $statement->fetchAll()]);
}

if ($action === 'products' && $method === 'POST') {
    requirePermission($user, 'products.manage');
    requireCsrf();
    $body = requestBody();
    $name = trim((string) ($body['name'] ?? ''));
    $sku = trim((string) ($body['sku'] ?? ''));
    $category = trim((string) ($body['category'] ?? ''));
    $quantity = filter_var($body['quantity'] ?? null, FILTER_VALIDATE_INT);
    $reorder = filter_var($body['reorder_level'] ?? null, FILTER_VALIDATE_INT);
    if ($name === '' || mb_strlen($name) > 160 || $quantity === false || $quantity < 0 || $reorder === false || $reorder < 0) {
        respond(['error' => 'تحقق من اسم المنتج والكمية وحد إعادة الطلب.'], 422);
    }
    $cost = cents($body['cost_price'] ?? null, 'سعر التكلفة');
    $price = cents($body['selling_price'] ?? null, 'سعر البيع');
    $pdo = db();
    $pdo->beginTransaction();
    try {
        $categoryId = null;
        if ($category !== '') {
            $statement = $pdo->prepare('INSERT INTO categories (name) VALUES (:name) ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)');
            $statement->execute(['name' => $category]);
            $categoryId = (int) $pdo->lastInsertId();
        }
        $statement = $pdo->prepare(
            'INSERT INTO products (category_id, name, sku, cost_price, selling_price, reorder_level)
             VALUES (:category_id, :name, :sku, :cost, :price, :reorder)'
        );
        $statement->execute([
            'category_id' => $categoryId,
            'name' => $name,
            'sku' => $sku !== '' ? $sku : null,
            'cost' => decimal($cost),
            'price' => decimal($price),
            'reorder' => $reorder,
        ]);
        $productId = (int) $pdo->lastInsertId();
        $warehouseId = defaultWarehouseId();
        $statement = $pdo->prepare('INSERT INTO warehouse_stock (warehouse_id, product_id, quantity) VALUES (:warehouse, :product, :quantity)');
        $statement->execute(['warehouse' => $warehouseId, 'product' => $productId, 'quantity' => $quantity]);
        if ($quantity > 0) {
            $statement = $pdo->prepare(
                "INSERT INTO stock_movements (warehouse_id, product_id, user_id, movement_type, quantity_delta, reason)
                 VALUES (:warehouse, :product, :user, 'opening', :quantity, 'رصيد افتتاحي')"
            );
            $statement->execute(['warehouse' => $warehouseId, 'product' => $productId, 'user' => $user['id'], 'quantity' => $quantity]);
        }
        audit($user, 'product.created', 'product', $productId);
        $pdo->commit();
        respond(['ok' => true, 'product_id' => $productId], 201);
    } catch (Throwable $exception) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $exception;
    }
}

if ($action === 'sales' && $method === 'GET') {
    requirePermission($user, 'sales.manage');
    $search = trim((string) ($_GET['search'] ?? ''));
    $statement = db()->prepare(
        'SELECT s.id, s.invoice_number, COALESCE(s.customer_name, c.name, "عميل نقدي") AS customer,
                s.payment_method, s.total_amount, s.amount_paid, s.status, s.created_at
         FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
         WHERE (:search = "" OR s.invoice_number LIKE :invoice_search OR COALESCE(s.customer_name, c.name, "") LIKE :customer_search)
         ORDER BY s.created_at DESC LIMIT 100'
    );
    $statement->execute([
        'search' => $search,
        'invoice_search' => '%' . $search . '%',
        'customer_search' => '%' . $search . '%',
    ]);
    respond(['sales' => $statement->fetchAll()]);
}

if ($action === 'sales' && $method === 'POST') {
    requirePermission($user, 'sales.manage');
    requireCsrf();
    $body = requestBody();
    $items = $body['items'] ?? null;
    $paymentMethod = (string) ($body['payment_method'] ?? 'cash');
    $customerName = trim((string) ($body['customer_name'] ?? ''));
    if (!is_array($items) || count($items) < 1 || count($items) > 100) {
        respond(['error' => 'أضف منتجًا واحدًا على الأقل إلى الفاتورة.'], 422);
    }
    if (!in_array($paymentMethod, ['cash', 'bank_transfer', 'electronic', 'credit'], true)) {
        respond(['error' => 'طريقة الدفع غير صالحة.'], 422);
    }

    $quantities = [];
    foreach ($items as $item) {
        $productId = filter_var($item['product_id'] ?? null, FILTER_VALIDATE_INT);
        $quantity = filter_var($item['quantity'] ?? null, FILTER_VALIDATE_INT);
        if (!$productId || $quantity === false || $quantity < 1 || $quantity > 100000) {
            respond(['error' => 'تحقق من المنتجات والكميات في الفاتورة.'], 422);
        }
        $quantities[$productId] = ($quantities[$productId] ?? 0) + $quantity;
    }

    $pdo = db();
    $pdo->beginTransaction();
    try {
        $warehouseId = defaultWarehouseId();
        $products = [];
        $stockQuery = $pdo->prepare(
            'SELECT p.id, p.name, p.selling_price, p.cost_price, COALESCE(ws.quantity, 0) AS quantity
             FROM products p LEFT JOIN warehouse_stock ws ON ws.product_id = p.id AND ws.warehouse_id = :warehouse
             WHERE p.id = :id AND p.is_active = 1 FOR UPDATE'
        );
        foreach ($quantities as $productId => $quantity) {
            $stockQuery->execute(['warehouse' => $warehouseId, 'id' => $productId]);
            $product = $stockQuery->fetch();
            if (!$product) {
                respond(['error' => 'أحد المنتجات المختارة غير متاح.'], 422);
            }
            if ((int) $product['quantity'] < $quantity) {
                respond(['error' => 'الكمية المتاحة لا تكفي للمنتج: ' . $product['name']], 422);
            }
            $product['quantity_to_sell'] = $quantity;
            $products[] = $product;
        }

        $subtotalCents = 0;
        $costCents = 0;
        foreach ($products as $product) {
            $subtotalCents += (int) round((float) $product['selling_price'] * 100) * $product['quantity_to_sell'];
            $costCents += (int) round((float) $product['cost_price'] * 100) * $product['quantity_to_sell'];
        }
        $paidCents = cents($body['amount_paid'] ?? 0, 'المبلغ المدفوع');
        if ($paidCents > $subtotalCents) {
            respond(['error' => 'المبلغ المدفوع لا يمكن أن يتجاوز إجمالي الفاتورة.'], 422);
        }
        $status = $paidCents === $subtotalCents ? 'paid' : ($paidCents > 0 ? 'partial' : 'unpaid');
        $invoiceNumber = 'INV-' . date('ymd') . '-' . strtoupper(bin2hex(random_bytes(3)));
        $statement = $pdo->prepare(
            'INSERT INTO sales (invoice_number, customer_name, user_id, warehouse_id, subtotal, total_amount, amount_paid, payment_method, status)
             VALUES (:invoice, :customer, :user, :warehouse, :subtotal, :total, :paid, :method, :status)'
        );
        $statement->execute([
            'invoice' => $invoiceNumber,
            'customer' => $customerName !== '' ? mb_substr($customerName, 0, 160) : null,
            'user' => $user['id'],
            'warehouse' => $warehouseId,
            'subtotal' => decimal($subtotalCents),
            'total' => decimal($subtotalCents),
            'paid' => decimal($paidCents),
            'method' => $paymentMethod,
            'status' => $status,
        ]);
        $saleId = (int) $pdo->lastInsertId();
        $itemInsert = $pdo->prepare(
            'INSERT INTO sale_items (sale_id, product_id, product_name, quantity, unit_price, unit_cost, line_total)
             VALUES (:sale, :product, :name, :quantity, :price, :cost, :total)'
        );
        $stockUpdate = $pdo->prepare(
            'UPDATE warehouse_stock SET quantity = quantity - :subtract_quantity
             WHERE warehouse_id = :warehouse AND product_id = :product AND quantity >= :minimum_quantity'
        );
        $movementInsert = $pdo->prepare(
            "INSERT INTO stock_movements (warehouse_id, product_id, user_id, movement_type, quantity_delta, reason, reference_type, reference_id)
             VALUES (:warehouse, :product, :user, 'sale', :delta, 'بيع من فاتورة', 'sale', :sale)"
        );
        foreach ($products as $product) {
            $quantity = (int) $product['quantity_to_sell'];
            $unitPrice = (int) round((float) $product['selling_price'] * 100);
            $unitCost = (int) round((float) $product['cost_price'] * 100);
            $itemInsert->execute([
                'sale' => $saleId,
                'product' => $product['id'],
                'name' => $product['name'],
                'quantity' => $quantity,
                'price' => decimal($unitPrice),
                'cost' => decimal($unitCost),
                'total' => decimal($unitPrice * $quantity),
            ]);
            $stockUpdate->execute([
                'subtract_quantity' => $quantity,
                'warehouse' => $warehouseId,
                'product' => $product['id'],
                'minimum_quantity' => $quantity,
            ]);
            if ($stockUpdate->rowCount() !== 1) {
                throw new RuntimeException('Stock changed during sale.');
            }
            $movementInsert->execute([
                'warehouse' => $warehouseId,
                'product' => $product['id'],
                'user' => $user['id'],
                'delta' => -$quantity,
                'sale' => $saleId,
            ]);
        }
        if ($paidCents > 0) {
            $statement = $pdo->prepare(
                'INSERT INTO payments (sale_id, user_id, amount, payment_method, direction, notes)
                 VALUES (:sale, :user, :amount, :method, "received", "دفعة عند إصدار الفاتورة")'
            );
            $statement->execute(['sale' => $saleId, 'user' => $user['id'], 'amount' => decimal($paidCents), 'method' => $paymentMethod]);
        }
        audit($user, 'sale.created', 'sale', $saleId, ['invoice_number' => $invoiceNumber, 'total' => decimal($subtotalCents), 'cost' => decimal($costCents)]);
        $pdo->commit();
        respond(['ok' => true, 'sale_id' => $saleId, 'invoice_number' => $invoiceNumber, 'total' => decimal($subtotalCents)], 201);
    } catch (Throwable $exception) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $exception;
    }
}

if ($action === 'users' && $method === 'GET') {
    requirePermission($user, 'users.manage');
    $users = db()->query(
        'SELECT u.id, u.name, u.email, r.name AS role, r.label AS role_label, u.created_at
         FROM users u JOIN roles r ON r.id = u.role_id
         ORDER BY u.created_at DESC, u.id DESC'
    );
    respond(['users' => $users->fetchAll()]);
}

if ($action === 'users' && $method === 'POST') {
    requirePermission($user, 'users.manage');
    requireCsrf();
    $body = requestBody();
    $name = trim((string) ($body['name'] ?? ''));
    $email = filter_var(trim((string) ($body['email'] ?? '')), FILTER_VALIDATE_EMAIL);
    $password = (string) ($body['password'] ?? '');
    $roleName = (string) ($body['role'] ?? '');
    $allowedRoles = ['warehouse_manager', 'sales', 'purchasing', 'accountant'];
    if ($name === '' || mb_strlen($name) > 160 || !$email || strlen($email) > 190) {
        respond(['error' => 'أدخل اسمًا وبريدًا إلكترونيًا صالحين.'], 422);
    }
    if (mb_strlen($password, 'UTF-8') < 12 || strlen($password) > 72) {
        respond(['error' => 'يجب أن تتكون كلمة المرور من 12 محرفًا على الأقل وألا تتجاوز الحد المسموح.'], 422);
    }
    if (!in_array($roleName, $allowedRoles, true)) {
        respond(['error' => 'الدور المختار غير صالح.'], 422);
    }

    $pdo = db();
    $statement = $pdo->prepare('SELECT id FROM roles WHERE name = :role');
    $statement->execute(['role' => $roleName]);
    $roleId = $statement->fetchColumn();
    if (!$roleId) {
        respond(['error' => 'الدور المختار غير موجود.'], 422);
    }

    $pdo->beginTransaction();
    try {
        $statement = $pdo->prepare(
            'INSERT INTO users (role_id, name, email, password_hash)
             VALUES (:role_id, :name, :email, :password_hash)'
        );
        $statement->execute([
            'role_id' => $roleId,
            'name' => $name,
            'email' => $email,
            'password_hash' => password_hash($password, PASSWORD_DEFAULT),
        ]);
        $newUserId = (int) $pdo->lastInsertId();
        audit($user, 'user.created', 'user', $newUserId, ['email' => $email, 'role' => $roleName]);
        $pdo->commit();
        respond(['ok' => true, 'user_id' => $newUserId], 201);
    } catch (PDOException $exception) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        if ($exception->getCode() === '23000') {
            respond(['error' => 'هذا البريد الإلكتروني مسجل بالفعل.'], 409);
        }
        throw $exception;
    } catch (Throwable $exception) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $exception;
    }
}

if ($action === 'dashboard' && $method === 'GET') {
    requirePermission($user, 'dashboard.view');
    $days = filter_var($_GET['days'] ?? 30, FILTER_VALIDATE_INT);
    if ($days === false || !in_array($days, [7, 30, 90], true)) {
        respond(['error' => 'الفترة الزمنية غير صالحة.'], 422);
    }
    $pdo = db();
    $warehouseId = defaultWarehouseId();
    $period = $pdo->prepare(
        'SELECT COALESCE(SUM(s.total_amount), 0) AS sales,
                COALESCE(SUM(s.total_amount - s.tax_amount - COALESCE(costs.cost_total, 0)), 0) AS profit
         FROM sales s
         LEFT JOIN (SELECT sale_id, SUM(quantity * unit_cost) AS cost_total FROM sale_items GROUP BY sale_id) costs ON costs.sale_id = s.id
         WHERE s.status <> "cancelled" AND s.created_at >= DATE_SUB(CURRENT_DATE, INTERVAL :days DAY)'
    );
    $period->bindValue(':days', $days, PDO::PARAM_INT);
    $period->execute();
    $summary = $period->fetch();

    $stock = $pdo->prepare(
        'SELECT COUNT(DISTINCT p.id) AS product_count,
                COALESCE(SUM(ws.quantity), 0) AS total_quantity,
                COALESCE(SUM(ws.quantity * p.cost_price), 0) AS inventory_value,
                SUM(CASE WHEN ws.quantity <= p.reorder_level THEN 1 ELSE 0 END) AS low_stock_count
         FROM products p JOIN warehouse_stock ws ON ws.product_id = p.id
         WHERE p.is_active = 1 AND ws.warehouse_id = :warehouse'
    );
    $stock->execute(['warehouse' => $warehouseId]);

    $daily = $pdo->prepare(
        'SELECT DATE(s.created_at) AS date,
                COALESCE(SUM(s.total_amount), 0) AS sales,
                COALESCE(SUM(s.total_amount - s.tax_amount - COALESCE(costs.cost_total, 0)), 0) AS profit
         FROM sales s
         LEFT JOIN (SELECT sale_id, SUM(quantity * unit_cost) AS cost_total FROM sale_items GROUP BY sale_id) costs ON costs.sale_id = s.id
         WHERE s.status <> "cancelled" AND s.created_at >= DATE_SUB(CURRENT_DATE, INTERVAL :days DAY)
         GROUP BY DATE(s.created_at) ORDER BY DATE(s.created_at)'
    );
    $daily->bindValue(':days', $days, PDO::PARAM_INT);
    $daily->execute();

    $lowStock = $pdo->prepare(
        'SELECT p.id, p.name, p.sku, p.reorder_level, ws.quantity
         FROM products p JOIN warehouse_stock ws ON ws.product_id = p.id
         WHERE p.is_active = 1 AND ws.warehouse_id = :warehouse AND ws.quantity <= p.reorder_level
         ORDER BY ws.quantity ASC, p.name LIMIT 8'
    );
    $lowStock->execute(['warehouse' => $warehouseId]);
    $lowStockRows = $lowStock->fetchAll();
    $recentSales = $pdo->query(
        'SELECT s.invoice_number, COALESCE(s.customer_name, c.name, "عميل نقدي") AS customer,
                s.payment_method, s.total_amount, s.status, s.created_at
         FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
         WHERE s.status <> "cancelled" ORDER BY s.created_at DESC LIMIT 6'
    );
    $periodSales = $pdo->prepare(
        'SELECT COUNT(*) AS count FROM sales WHERE status <> "cancelled" AND created_at >= DATE_SUB(CURRENT_DATE, INTERVAL :days DAY)'
    );
    $periodSales->bindValue(':days', $days, PDO::PARAM_INT);
    $periodSales->execute();
    $alerts = [];
    foreach ($lowStockRows as $product) {
        $alerts[] = [
            'type' => (int) $product['quantity'] === 0 ? 'danger' : 'warning',
            'title' => (int) $product['quantity'] === 0 ? 'نفدت الكمية' : 'كمية منخفضة',
            'message' => $product['name'] . ' — المتوفر ' . $product['quantity'] . ' من ' . $product['reorder_level'],
        ];
    }
    respond([
        'summary' => array_merge($summary, $stock->fetch(), ['sales_count' => (int) $periodSales->fetchColumn()]),
        'daily' => $daily->fetchAll(),
        'low_stock' => $lowStockRows,
        'recent_sales' => $recentSales->fetchAll(),
        'alerts' => $alerts,
    ]);
}

if ($action === 'insights' && $method === 'GET') {
    requirePermission($user, 'dashboard.view');
    $pdo = db();
    $statement = $pdo->prepare(
        'SELECT p.id, p.name, p.reorder_level, COALESCE(stock.quantity, 0) AS quantity,
                COALESCE(sold.units_sold_90d, 0) AS units_sold_90d
         FROM products p
         LEFT JOIN (SELECT product_id, SUM(quantity) AS quantity FROM warehouse_stock GROUP BY product_id) stock
                ON stock.product_id = p.id
         LEFT JOIN (
             SELECT si.product_id, SUM(si.quantity) AS units_sold_90d
             FROM sale_items si JOIN sales s ON s.id = si.sale_id
             WHERE s.created_at >= DATE_SUB(CURRENT_DATE, INTERVAL 90 DAY) AND s.status <> "cancelled"
             GROUP BY si.product_id
         ) sold ON sold.product_id = p.id
         WHERE p.is_active = 1'
    );
    $statement->execute();
    $python = getenv('INVENTORY_PYTHON_BIN') ?: 'python3';
    $script = __DIR__ . '/../smart/analytics.py';
    $process = proc_open(
        [$python, $script],
        [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']],
        $pipes
    );
    if (!is_resource($process)) {
        respond(['error' => 'تعذر تشغيل خدمة التحليل الذكي. تحقق من إعداد Python.'], 503);
    }
    fwrite($pipes[0], json_encode(['products' => $statement->fetchAll()], JSON_UNESCAPED_UNICODE));
    fclose($pipes[0]);
    $output = stream_get_contents($pipes[1]);
    fclose($pipes[1]);
    $errorOutput = stream_get_contents($pipes[2]);
    fclose($pipes[2]);
    $exitCode = proc_close($process);
    $insights = json_decode((string) $output, true);
    if ($exitCode !== 0 || !is_array($insights)) {
        error_log('Smart analytics failed: ' . $errorOutput);
        respond(['error' => 'تعذر إنشاء التحليل الذكي. تحقق من سجل الخادم.'], 502);
    }
    respond($insights);
}

respond(['error' => 'المسار المطلوب غير موجود.'], 404);
