#!/usr/bin/env bash
# Owner: Kezia | Purpose: Back up FreshTrack for point-in-time recovery.
# Target Engine: MySQL 8.0+ (InnoDB + Binary Logging)
#
# Overview:
#   Provides an InnoDB-safe logical backup workflow (mysqldump) and a documented
#   Point-in-Time Recovery (PITR) workflow (mysql + mysqlbinlog) for FreshTrack.
#
# Prerequisites:
#   1. MySQL 8.0+ client tools on PATH: mysql, mysqldump, mysqlbinlog
#   2. Binary logging enabled on the MySQL server (log_bin = ON; default in MySQL 8.0)
#   3. MySQL account with sufficient privileges (e.g., root or backup DBA user with
#      SELECT, SHOW VIEW, TRIGGER, LOCK TABLES/RELOAD, EVENT, REPLICATION CLIENT)
#
# Authentication (choose one — never hardcode passwords in scripts):
#   Option A (Recommended for automation):
#     MYSQL_DEFAULTS_FILE=~/.my.cnf ./scripts/pitr_backup.sh backup
#   Option B (Interactive prompt — prompts once if MYSQL_PWD is unset):
#     MYSQL_USER=root ./scripts/pitr_backup.sh backup
#   Option C (Environment variable):
#     MYSQL_USER=root MYSQL_PWD='<secret>' ./scripts/pitr_backup.sh backup

set -euo pipefail

# =============================================================================
# Configuration (override via environment variables as needed)
# =============================================================================
DB_NAME="${DB_NAME:-freshtrack}"
MYSQL_HOST="${MYSQL_HOST:-127.0.0.1}"
MYSQL_PORT="${MYSQL_PORT:-3306}"
MYSQL_USER="${MYSQL_USER:-root}"
MYSQL_DEFAULTS_FILE="${MYSQL_DEFAULTS_FILE:-}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"

MYSQL_ARGS=()

# =============================================================================
# Helper Functions
# =============================================================================
log_info() {
    printf '[INFO]  %s\n' "$*"
}

log_warn() {
    printf '[WARN]  %s\n' "$*" >&2
}

log_error() {
    printf '[ERROR] %s\n' "$*" >&2
}

require_command() {
    local cmd="$1"
    if ! command -v "${cmd}" >/dev/null 2>&1; then
        log_error "Required MySQL 8.0 tool not found on PATH: ${cmd}"
        exit 1
    fi
}

# Build safe connection arguments for mysql and mysqldump.
# Note: --defaults-extra-file must always be the very first option passed.
init_mysql_auth() {
    MYSQL_ARGS=()
    if [[ -n "${MYSQL_DEFAULTS_FILE}" ]]; then
        if [[ ! -r "${MYSQL_DEFAULTS_FILE}" ]]; then
            log_error "MYSQL_DEFAULTS_FILE is not readable: ${MYSQL_DEFAULTS_FILE}"
            exit 1
        fi
        MYSQL_ARGS=(--defaults-extra-file="${MYSQL_DEFAULTS_FILE}")
    else
        MYSQL_ARGS=(-h "${MYSQL_HOST}" -P "${MYSQL_PORT}" -u "${MYSQL_USER}")
        if [[ -z "${MYSQL_PWD:-}" ]]; then
            read -r -s -p "MySQL password for ${MYSQL_USER}@${MYSQL_HOST}:${MYSQL_PORT}: " MYSQL_PWD
            printf '\n' >&2
            export MYSQL_PWD
        fi
    fi
}

# Detect the MySQL 8.0 binary-log coordinate flag:
#   - MySQL 8.0.26+ prefers --source-data=2 (replaces deprecated --master-data=2)
#   - MySQL 8.0.0–8.0.25 uses --master-data=2
detect_source_data_flag() {
    if mysqldump --help 2>/dev/null | grep -q -- '--source-data'; then
        printf '%s' '--source-data=2'
    else
        printf '%s' '--master-data=2'
    fi
}

# Extract the commented binlog filename and position written by --source-data=2
# or --master-data=2 near the top of the SQL dump file.
# Output format: "<binlog_file> <binlog_pos>" (empty if not found).
extract_binlog_coords() {
    local dump_file="$1"
    local coord_line=""
    local log_file=""
    local log_pos=""

    coord_line="$(grep -m 1 -E 'CHANGE (REPLICATION SOURCE|MASTER) TO' "${dump_file}" || true)"
    if [[ -z "${coord_line}" ]]; then
        return 0
    fi

    log_file="$(printf '%s\n' "${coord_line}" | sed -nE "s/.*(SOURCE|MASTER)_LOG_FILE='([^']+)'.*/\2/p")"
    log_pos="$(printf '%s\n' "${coord_line}" | sed -nE "s/.*(SOURCE|MASTER)_LOG_POS=([0-9]+).*/\2/p")"

    if [[ -n "${log_file}" && -n "${log_pos}" ]]; then
        printf '%s %s\n' "${log_file}" "${log_pos}"
    fi
}

# =============================================================================
# 1. Status: Verify Binary Logging Configuration on MySQL 8.0
# =============================================================================
cmd_status() {
    require_command mysql
    init_mysql_auth

    log_info "Checking binary logging status on ${MYSQL_HOST}:${MYSQL_PORT}..."
    mysql "${MYSQL_ARGS[@]}" --table -e "
        SELECT VERSION() AS mysql_version;
        SHOW VARIABLES WHERE Variable_name IN (
            'log_bin',
            'log_bin_basename',
            'binlog_format',
            'binlog_expire_logs_seconds',
            'event_scheduler'
        );
        SHOW BINARY LOGS;
    "
}

# =============================================================================
# 2. Backup: InnoDB-Safe Full Logical Backup with PITR Coordinates
# =============================================================================
cmd_backup() {
    require_command mysql
    require_command mysqldump
    init_mysql_auth

    # Verify binary logging is enabled so the backup supports PITR.
    local log_bin_state=""
    log_bin_state="$(mysql "${MYSQL_ARGS[@]}" -Nse "SELECT @@GLOBAL.log_bin;" 2>/dev/null || true)"
    if [[ "${log_bin_state}" != "1" && "${log_bin_state}" != "ON" ]]; then
        log_warn "MySQL binary logging (log_bin) appears to be OFF."
        log_warn "Point-in-Time Recovery requires log_bin=ON in my.ini / my.cnf."
    fi

    mkdir -p "${BACKUP_DIR}"

    local timestamp=""
    local dump_file=""
    local tmp_dump_file=""
    local source_data_flag=""

    timestamp="$(date +%Y%m%d_%H%M%S)"
    dump_file="${BACKUP_DIR}/${DB_NAME}_${timestamp}.sql"
    tmp_dump_file="${dump_file}.tmp"
    source_data_flag="$(detect_source_data_flag)"

    log_info "Starting InnoDB-safe full backup of '${DB_NAME}'..."
    log_info "Output file     : ${dump_file}"
    log_info "Binlog coord opt: ${source_data_flag}"

    # InnoDB-safe mysqldump flags explained:
    #   --single-transaction : Takes a consistent MVCC snapshot without locking InnoDB tables.
    #   --routines           : Includes stored procedures (sp_fefo_deduct, sp_evaluate_batch_statuses,
    #                          sp_refresh_monthly_summary).
    #   --events             : Includes scheduled MySQL Events (evt_daily_evaluate_batch_statuses,
    #                          evt_refresh_monthly_summary).
    #   --triggers           : Includes any table triggers.
    #   --flush-logs         : Rotates to a fresh binary log file at backup start for a clean PITR boundary.
    #   --source-data=2      : Records the exact binlog file & position as a SQL comment in the dump
    #     (or --master-data=2) (used as the --start-position anchor during PITR replay).
    #   --hex-blob           : Safely encodes binary/BLOB values in hexadecimal.
    #   --databases          : Emits CREATE DATABASE IF NOT EXISTS and USE statements.
    if ! mysqldump "${MYSQL_ARGS[@]}" \
        --single-transaction \
        --routines \
        --events \
        --triggers \
        --flush-logs \
        "${source_data_flag}" \
        --hex-blob \
        --databases "${DB_NAME}" \
        > "${tmp_dump_file}"; then
        log_error "mysqldump failed; removing incomplete backup file."
        rm -f "${tmp_dump_file}"
        exit 1
    fi

    if [[ ! -s "${tmp_dump_file}" ]]; then
        log_error "Backup file is empty: ${tmp_dump_file}"
        rm -f "${tmp_dump_file}"
        exit 1
    fi

    mv "${tmp_dump_file}" "${dump_file}"

    # Report recorded PITR coordinates from the dump header.
    local coords=""
    local binlog_file=""
    local binlog_pos=""
    coords="$(extract_binlog_coords "${dump_file}")"
    if [[ -n "${coords}" ]]; then
        read -r binlog_file binlog_pos <<< "${coords}"
        log_info "Backup complete!"
        log_info "PITR start file : ${binlog_file}"
        log_info "PITR start pos  : ${binlog_pos}"
    else
        log_warn "Backup completed, but no binlog coordinate header was found in ${dump_file}."
    fi

    # Print checksum for integrity verification if available.
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum "${dump_file}"
    elif command -v shasum >/dev/null 2>&1; then
        shasum -a 256 "${dump_file}"
    fi
}

# =============================================================================
# 3. Restore: Full Dump Restore + Point-in-Time Binary Log Replay (PITR)
#
#    Recovery steps performed by this function:
#      Step A — Restore the baseline .sql dump produced by `backup`.
#      Step B — Replay MySQL binary log events from the dump's recorded
#               binlog position up to `--stop-datetime` (right before an
#               accidental DELETE/DROP/UPDATE) using `mysqlbinlog | mysql`.
#
#    Usage:
#      ./scripts/pitr_backup.sh restore [--dry-run] \
#          <backup.sql> "<YYYY-MM-DD HH:MM:SS>" <binlog_file1> [binlog_file2 ...]
# =============================================================================
cmd_restore() {
    local dry_run="false"
    if [[ "${1:-}" == "--dry-run" ]]; then
        dry_run="true"
        shift
    fi

    if [[ "$#" -lt 3 ]]; then
        log_error "Missing arguments for restore."
        show_help
        exit 1
    fi

    local backup_file="$1"
    local stop_datetime="$2"
    shift 2
    local binlog_files=("$@")

    # Validate backup file, timestamp format, and binary log files before touching MySQL.
    if [[ ! -r "${backup_file}" ]]; then
        log_error "Backup SQL file not found or not readable: ${backup_file}"
        exit 1
    fi

    if [[ ! "${stop_datetime}" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}[[:space:]][0-9]{2}:[0-9]{2}:[0-9]{2}$ ]]; then
        log_error "Invalid --stop-datetime format: '${stop_datetime}'"
        log_error "Expected format: 'YYYY-MM-DD HH:MM:SS' (e.g., '2026-12-09 14:31:59')."
        exit 1
    fi

    local binlog=""
    for binlog in "${binlog_files[@]}"; do
        if [[ ! -r "${binlog}" ]]; then
            log_error "Binary log file not found or not readable: ${binlog}"
            exit 1
        fi
    done

    # Read PITR starting coordinates embedded in the dump header.
    local coords=""
    local dump_binlog_file=""
    local dump_binlog_pos=""
    local first_binlog_base=""
    local binlog_args=(--database="${DB_NAME}" --stop-datetime="${stop_datetime}")

    coords="$(extract_binlog_coords "${backup_file}")"
    if [[ -n "${coords}" ]]; then
        read -r dump_binlog_file dump_binlog_pos <<< "${coords}"
        first_binlog_base="$(basename "${binlog_files[0]}")"
        log_info "Dump recorded binlog anchor: ${dump_binlog_file} @ position ${dump_binlog_pos}"

        if [[ "${first_binlog_base}" == "${dump_binlog_file}" ]]; then
            # In mysqlbinlog, --start-position applies only to the first log file
            # listed on the command line; subsequent files replay from their start.
            binlog_args=(
                --database="${DB_NAME}"
                --start-position="${dump_binlog_pos}"
                --stop-datetime="${stop_datetime}"
            )
        else
            log_warn "First provided binlog (${first_binlog_base}) differs from dump anchor (${dump_binlog_file})."
            log_warn "Omitting --start-position so replay starts from the beginning of ${first_binlog_base}."
        fi
    else
        log_warn "No binlog anchor comment found in ${backup_file}; replaying provided binlogs up to ${stop_datetime}."
    fi

    if [[ "${dry_run}" == "true" ]]; then
        log_info "DRY RUN — No changes will be applied to MySQL."
        printf '\n# Step 1: Restore baseline full backup\n'
        printf 'mysql -h %q -P %q -u %q < %q\n' \
            "${MYSQL_HOST}" "${MYSQL_PORT}" "${MYSQL_USER}" "${backup_file}"
        printf '\n# Step 2: Replay binary logs up to target recovery point\n'
        printf 'mysqlbinlog'
        printf ' %q' "${binlog_args[@]}" "${binlog_files[@]}"
        printf ' | mysql -h %q -P %q -u %q\n\n' \
            "${MYSQL_HOST}" "${MYSQL_PORT}" "${MYSQL_USER}"
        return 0
    fi

    require_command mysql
    require_command mysqlbinlog
    init_mysql_auth

    # Step A: Restore the baseline full logical backup.
    log_info "Step 1/2: Restoring baseline full backup '${backup_file}'..."
    mysql "${MYSQL_ARGS[@]}" < "${backup_file}"

    # Step B: Replay binary log events up to the target timestamp.
    log_info "Step 2/2: Replaying binary logs for '${DB_NAME}' up to '${stop_datetime}'..."
    mysqlbinlog "${binlog_args[@]}" "${binlog_files[@]}" \
        | mysql "${MYSQL_ARGS[@]}"

    log_info "Point-in-Time Recovery completed up to '${stop_datetime}'."
    log_info "Recommended next step: verify row counts and re-run CALL sp_refresh_monthly_summary();"
}

# =============================================================================
# Help & Copy-Paste PITR Walkthrough
# =============================================================================
show_help() {
    cat <<'EOF'
FreshTrack MySQL 8.0 Backup & Point-in-Time Recovery (PITR) Script

Usage:
  ./scripts/pitr_backup.sh status
  ./scripts/pitr_backup.sh backup
  ./scripts/pitr_backup.sh restore [--dry-run] <backup.sql> "<YYYY-MM-DD HH:MM:SS>" <binlog_file...>
  ./scripts/pitr_backup.sh help

Environment Variables:
  DB_NAME              Target database name         (default: freshtrack)
  MYSQL_HOST           MySQL server host            (default: 127.0.0.1)
  MYSQL_PORT           MySQL server port            (default: 3306)
  MYSQL_USER           MySQL username               (default: root)
  MYSQL_PWD            MySQL password               (optional; prompted if unset)
  MYSQL_DEFAULTS_FILE  Path to .my.cnf credentials  (optional; recommended for cron)
  BACKUP_DIR           Directory for .sql backups   (default: ./backups)

Manual PITR Disaster-Recovery Example (for demos / runbooks):
  1. Take a baseline InnoDB-safe full backup (rotates binlog via --flush-logs):
       ./scripts/pitr_backup.sh backup
       # Suppose this creates: backups/freshtrack_20261209_140000.sql
       # Recorded header:      SOURCE_LOG_FILE='binlog.000004', SOURCE_LOG_POS=157

  2. Suppose an accidental DELETE occurs at 2026-12-09 14:32:00.
     Inspect binary logs to locate the exact timestamp before the mistake:
       mysqlbinlog --database=freshtrack --base64-output=DECODE-ROWS -v \
           /var/lib/mysql/binlog.000004 | less

  3. Preview the exact restore commands without modifying MySQL (--dry-run):
       ./scripts/pitr_backup.sh restore --dry-run \
           backups/freshtrack_20261209_140000.sql \
           "2026-12-09 14:31:59" \
           /var/lib/mysql/binlog.000004

  4. Execute Point-in-Time Recovery up to 1 second before the accidental DELETE:
       ./scripts/pitr_backup.sh restore \
           backups/freshtrack_20261209_140000.sql \
           "2026-12-09 14:31:59" \
           /var/lib/mysql/binlog.000004

  (On Windows MySQL 8.0, binary logs typically reside in:
   C:/ProgramData/MySQL/MySQL Server 8.0/Data/binlog.00000X)
EOF
}

# =============================================================================
# Main Entrypoint
# =============================================================================
main() {
    local subcommand="${1:-help}"
    shift || true

    case "${subcommand}" in
        backup)
            cmd_backup "$@"
            ;;
        restore)
            cmd_restore "$@"
            ;;
        status)
            cmd_status "$@"
            ;;
        help|-h|--help)
            show_help
            ;;
        *)
            log_error "Unknown subcommand: ${subcommand}"
            show_help
            exit 1
            ;;
    esac
}

main "$@"
