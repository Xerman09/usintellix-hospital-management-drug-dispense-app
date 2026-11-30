<?php
// Phase 13 role check: drives the real RoleAccess class and the real route role
// lists, the same way the Phase 0.5 check did. Read-only; touches no database.
// Run from anywhere: php tools/check_phase13_roles.php (the HMS checkout sits next to this app).
$backend = dirname(__DIR__, 2) . '/usintellix-hospital-management-system/backend';
require $backend . '/app/Core/Database.php';
require $backend . '/app/Core/RoleAccess.php';
require $backend . '/app/Modules/PurchaseOrders/Services/PurchaseOrderService.php';
require $backend . '/app/Modules/StockCounts/Services/StockCountService.php';
require $backend . '/app/Modules/StockTransfers/Services/StockTransferService.php';

use App\Core\RoleAccess;
use App\Modules\StockCounts\Services\StockCountService as SC;
use App\Modules\StockTransfers\Services\StockTransferService as ST;

$inline = ['admin', 'receptionist', 'doctor'];
$countView = array_values(array_unique(array_merge(SC::COUNTER_ROLES, SC::APPROVER_ROLES)));

// [role, route roles, method, path, expected]
$cases = [
    // granted by this phase
    ['pharmacist', $inline, 'POST', '/drug-inventory/receive', true],
    ['pharmacist', $inline, 'POST', '/drug-inventory/quarantine/scan', true],
    ['pharmacist', $inline, 'POST', '/drug-inventory/quarantine/release', true],
    ['pharmacist', $inline, 'POST', '/drug-inventory/recalls/status', true],
    ['pharmacist', SC::COUNTER_ROLES, 'POST', '/stock-counts', true],
    ['pharmacist', SC::COUNTER_ROLES, 'PUT', '/stock-counts', true],
    ['pharmacist', $countView, 'GET', '/stock-counts', true],
    ['pharmacist', $countView, 'GET', '/stock-counts/detail', true],
    ['pharmacist', $countView, 'GET', '/stock-counts/options', true],
    ['pharmacist', $countView, 'POST', '/stock-counts/cancel', true],
    // already open before this phase (transfers, reads)
    ['pharmacist', ST::STAFF_ROLES, 'POST', '/stock-transfers', true],
    ['pharmacist', ST::STAFF_ROLES, 'POST', '/stock-transfers/send', true],
    ['pharmacist', ST::STAFF_ROLES, 'POST', '/stock-transfers/receive', true],
    ['pharmacist', ST::VIEW_ROLES, 'GET', '/stock-transfers', true],
    ['pharmacist', $inline, 'GET', '/drug-inventory/quarantine', true],
    ['pharmacist', $inline, 'GET', '/drug-inventory/quarantine/logs', true],
    ['pharmacist', $inline, 'GET', '/drug-inventory/recalls', true],
    ['pharmacist', $inline, 'GET', '/drug-inventory/recalls/detail', true],
    ['pharmacist', $inline, 'GET', '/drug-inventory/destroyed', true],
    ['pharmacist', $inline, 'GET', '/drug-inventory/options', true],
    // must stay closed
    ['pharmacist', $inline, 'POST', '/drug-inventory/destroy', false],
    ['pharmacist', $inline, 'POST', '/drug-inventory/transfer', false],
    ['pharmacist', $inline, 'POST', '/drug-inventory/recalls', false],
    ['pharmacist', $inline, 'POST', '/drug-inventory', false],
    ['pharmacist', $inline, 'PUT', '/drug-inventory', false],
    ['pharmacist', $inline, 'DELETE', '/drug-inventory', false],
    ['pharmacist', $inline, 'POST', '/warehouses', false],
    ['pharmacist', SC::APPROVER_ROLES, 'POST', '/stock-counts/approve', false],
    ['pharmacist', SC::APPROVER_ROLES, 'POST', '/stock-counts/reject', false],
    // regression: other roles unchanged
    ['receptionist', $inline, 'POST', '/drug-inventory/receive', true],
    ['doctor', SC::COUNTER_ROLES, 'POST', '/stock-counts', true],
    ['nurse', $inline, 'POST', '/drug-inventory/receive', false],
    ['nurse', SC::COUNTER_ROLES, 'POST', '/stock-counts', false],
    ['patient', $inline, 'POST', '/drug-inventory/quarantine/release', false],
    ['accountant', SC::COUNTER_ROLES, 'POST', '/stock-counts', false],
    ['accountant', SC::APPROVER_ROLES, 'POST', '/stock-counts/approve', true],
];

$fail = 0;
foreach ($cases as [$role, $roles, $method, $path, $want]) {
    $got = RoleAccess::allows($role, $roles, $method, $path);
    $ok = $got === $want;
    $fail += $ok ? 0 : 1;
    printf("%s  %-11s %-6s %-40s want=%s got=%s\n", $ok ? 'PASS' : 'FAIL', $role, $method, $path, $want ? 'allow' : 'deny', $got ? 'allow' : 'deny');
}
// The service's own in-body checks use exact role membership, not grants.
$svc = [
    ['pharmacist can start/enter counts', in_array('pharmacist', SC::COUNTER_ROLES, true), true],
    ['pharmacist cannot approve counts', in_array('pharmacist', SC::APPROVER_ROLES, true), false],
];
foreach ($svc as [$label, $got, $want]) {
    $ok = $got === $want;
    $fail += $ok ? 0 : 1;
    printf("%s  service: %s\n", $ok ? 'PASS' : 'FAIL', $label);
}
$total = count($cases) + count($svc);
echo $fail ? "\n{$fail} of {$total} FAILED\n" : "\nALL {$total} PASS\n";
exit($fail ? 1 : 0);
