<?php
declare(strict_types=1);

namespace SiteCms;

/** Optional, server-side only. Store the generated file outside the web root. */
final class SecurityReporter
{
    public static function category(string $path, int $status): ?string
    {
        if (!in_array($status, [401, 403, 404, 429], true)) return null;
        if ($path === '/.siteops-tripwire/archive') return 'tripwire';
        if (preg_match('~^/(?:\.env(?:\.\w+)?|\.git(?:/.*)?)$~iD', $path)) return 'config';
        if (preg_match('~^/backup\.(?:zip|sql|tar\.gz)$~iD', $path)) return 'archive';
        if ($status === 404 && preg_match('~^/(?:wp-login\.php|wp-admin(?:/.*)?|phpmyadmin/?)$~iD', $path)) return 'admin';
        if (in_array($status, [401, 429], true) && in_array($path, ['/login','/admin/login','/admin/login/'], true)) return 'login';
        return null;
    }

    public static function watch(string $endpoint, string $token, string $storage): void
    {
        if (PHP_SAPI === 'cli' || !function_exists('curl_init') || !str_starts_with($endpoint, 'https://')) return;
        $path = (string)parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
        register_shutdown_function(static function () use ($path, $endpoint, $token, $storage) {
            try {
                $status = (int)http_response_code();
                $key = self::category($path, $status);
                if (function_exists('fastcgi_finish_request')) fastcgi_finish_request();
                self::flush($endpoint, $token, $storage, $key, $status === 429);
            } catch (\Throwable) {
                // A failed report must never affect the host website.
            }
        });
    }

    private static function flush(string $endpoint, string $token, string $storage, ?string $key, bool $limited): void
    {
        $file = $storage.'/.siteops-security-'.substr(hash('sha256', $token), 0, 12).'.json';
        $fp = @fopen($file, 'c+');
        if (!$fp || !flock($fp, LOCK_EX)) return;
        @chmod($file, 0600);
        $state = json_decode((string)stream_get_contents($fp, 8192), true) ?: [];
        // An empty heartbeat object decodes to [] in associative mode.
        // Restore the wire format even when a pending batch is re-saved.
        if (isset($state['batch'])) $state['batch']['counts'] = (object)($state['batch']['counts'] ?? []);
        $now = time();
        if ($key !== null) {
            foreach ($limited ? [$key, 'limited'] : [$key] as $field) {
                $state['counts'][$field] = min(100000, ($state['counts'][$field] ?? 0) + 1);
            }
        }
        // Keep one in-flight batch with a stable id for idempotent retries.
        $send = ($state['retry'] ?? 0) <= $now && (!empty($state['counts']) || isset($state['batch']) || ($state['heartbeat'] ?? 0) <= $now);
        if ($send) {
            if (!isset($state['batch'])) {
                $state['batch'] = ['batch' => bin2hex(random_bytes(16)), 'counts' => (object)($state['counts'] ?? [])];
                $state['counts'] = [];
            }
            $state['retry'] = $now + 60;
        }
        if ($key !== null || $send) self::save($fp, $state);
        flock($fp, LOCK_UN);
        if (!$send) { fclose($fp); return; }
        $ch = curl_init($endpoint);
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => json_encode($state['batch'], JSON_THROW_ON_ERROR),
            CURLOPT_HTTPHEADER => ['Authorization: Bearer '.$token, 'Content-Type: application/json'],
            CURLOPT_CONNECTTIMEOUT_MS => 500, CURLOPT_TIMEOUT_MS => 1500,
            CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_SSL_VERIFYPEER => true, CURLOPT_SSL_VERIFYHOST => 2
        ]);
        if (curl_exec($ch) !== false && curl_getinfo($ch, CURLINFO_RESPONSE_CODE) === 204 && flock($fp, LOCK_EX)) {
            rewind($fp);
            $fresh = json_decode((string)stream_get_contents($fp, 8192), true);
            if (($fresh['batch']['batch'] ?? '') === $state['batch']['batch']) {
                unset($fresh['batch']);
                $fresh['heartbeat'] = $now + 21600;
                self::save($fp, $fresh);
            }
        }
        fclose($fp);
    }

    private static function save($fp, array $state): void
    {
        rewind($fp);
        ftruncate($fp, 0);
        fwrite($fp, json_encode($state, JSON_THROW_ON_ERROR));
        fflush($fp);
    }
}
