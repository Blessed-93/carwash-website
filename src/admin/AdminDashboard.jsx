import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  CalendarDays,
  RefreshCw,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { adminApi } from '../services/adminApi';

const AdminDashboardCharts = lazy(() => import('./AdminDashboardCharts.jsx'));

const periods = [
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'This week' },
  { value: 'month', label: 'This month' },
  { value: 'year', label: 'This year' },
  { value: 'custom', label: 'Custom range' },
];

const formatMoney = (value) =>
  `KSh ${Number(value ?? 0).toLocaleString('en-KE', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;

const formatCount = (value) =>
  Number(value ?? 0).toLocaleString('en-KE');

function getKenyaDate() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(
    parts
      .filter((part) => part.type !== 'literal')
      .map(({ type, value }) => [type, value])
  );

  return `${values.year}-${values.month}-${values.day}`;
}

function formatDate(value) {
  if (!value) return '—';

  return new Intl.DateTimeFormat('en-KE', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(`${String(value).slice(0, 10)}T00:00:00.000Z`));
}

function formatDateTime(value) {
  if (!value) return '—';

  return new Intl.DateTimeFormat('en-KE', {
    timeZone: 'Africa/Nairobi',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

function formatBookingTime(value) {
  return value ? String(value).slice(0, 5) : '';
}

function formatTrendLabel(value, monthly) {
  const date = new Date(`${value}T00:00:00.000Z`);

  return new Intl.DateTimeFormat('en-KE', {
    timeZone: 'UTC',
    ...(monthly
      ? { month: 'short', year: '2-digit' }
      : { day: 'numeric', month: 'short' }),
  }).format(date);
}

function formatCompactNumber(value) {
  return new Intl.NumberFormat('en-KE', {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(Number(value ?? 0));
}

function getComparisonText(metric) {
  if (metric.change_percent === null) {
    return metric.current > 0
      ? 'No previous-period baseline'
      : 'No previous-period activity';
  }

  if (metric.change_percent === 0) {
    return 'No change from previous period';
  }

  return `${Math.abs(metric.change_percent).toLocaleString('en-KE', {
    maximumFractionDigits: 1,
  })}% vs previous period`;
}

function MetricCard({ label, metric, money = false, inverse = false, caption }) {
  const change = metric.change_percent;
  const positive = change > 0;
  const isImprovement = inverse ? !positive : positive;
  const ChangeIcon = positive ? ArrowUpRight : ArrowDownRight;
  const comparisonClass =
    change === 0 || change === null
      ? 'dashboard-comparison-neutral'
      : isImprovement
        ? 'dashboard-comparison-positive'
        : 'dashboard-comparison-negative';

  return (
    <article className="dashboard-metric-card">
      <div className="dashboard-metric-heading">
        <h3>{label}</h3>
        <span className="dashboard-metric-period">Selected period</span>
      </div>
      <p className="dashboard-metric-value">
        {money ? formatMoney(metric.current) : formatCount(metric.current)}
      </p>
      <div className={`dashboard-comparison ${comparisonClass}`}>
        {change !== null && change !== 0 && <ChangeIcon size={15} aria-hidden="true" />}
        <span>{getComparisonText(metric)}</span>
      </div>
      <p className="dashboard-metric-caption">{caption}</p>
    </article>
  );
}

function EmptyChart({ children }) {
  return (
    <div className="dashboard-chart-empty">
      <CalendarDays size={20} aria-hidden="true" />
      <p>{children}</p>
    </div>
  );
}

function DistributionList({ items, total, kind }) {
  return (
    <div className={`dashboard-distribution dashboard-distribution-${kind}`}>
      {items.map((item) => {
        const share = total > 0 ? (item.bookings / total) * 100 : 0;

        return (
          <div className="dashboard-distribution-item" key={item.status}>
            <div className="dashboard-distribution-label">
              <span className={`dashboard-status-dot ${item.status}`} />
              <span>{item.label}</span>
              <strong>{formatCount(item.bookings)}</strong>
            </div>
            <div
              className="dashboard-distribution-track"
              role="progressbar"
              aria-label={`${item.label} bookings`}
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={item.bookings}
            >
              <span
                className={`dashboard-distribution-fill ${item.status}`}
                style={{ width: `${share}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ActivityEmpty({ children }) {
  return <p className="dashboard-activity-empty">{children}</p>;
}

export default function AdminDashboard() {
  const today = useMemo(() => getKenyaDate(), []);
  const currentYear = Number(today.slice(0, 4));
  const [period, setPeriod] = useState('month');
  const [startDate, setStartDate] = useState(`${today.slice(0, 7)}-01`);
  const [endDate, setEndDate] = useState(today);
  const [reportYear, setReportYear] = useState(currentYear);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();

    if (period === 'custom' && (!startDate || !endDate || startDate > endDate)) {
      return () => controller.abort();
    }

    const filters = { period, year: reportYear };
    if (period === 'custom') {
      filters.startDate = startDate;
      filters.endDate = endDate;
    }

    adminApi
      .getDashboardAnalytics(filters, { signal: controller.signal })
      .then(setAnalytics)
      .catch((requestError) => {
        if (!controller.signal.aborted) {
          setError(
            requestError.message || 'Unable to load dashboard analytics.'
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [period, startDate, endDate, reportYear, refreshVersion]);

  const revenueChartData = useMemo(
    () =>
      (analytics?.monthly_revenue ?? []).map((item) => ({
        ...item,
        label: new Intl.DateTimeFormat('en-KE', { month: 'short' }).format(
          new Date(Date.UTC(2025, item.month - 1, 1))
        ),
      })),
    [analytics]
  );
  const bookingChartData = useMemo(
    () =>
      (analytics?.booking_trends ?? []).map((item) => ({
        ...item,
        label: formatTrendLabel(
          item.bucket,
          (analytics?.booking_trends.length ?? 0) > 31
        ),
      })),
    [analytics]
  );

  const bookingTotal = analytics?.booking_statuses.reduce(
    (total, item) => total + item.bookings,
    0
  ) ?? 0;
  const paymentTotal = analytics?.payment_performance.reduce(
    (total, item) => total + item.bookings,
    0
  ) ?? 0;
  const maxServiceRevenue = Math.max(
    0,
    ...(analytics?.service_performance.map((service) => service.revenue) ?? [])
  );
  const hasRevenue = revenueChartData.some(
    (item) => item.current_year > 0 || item.previous_year > 0
  );
  const hasBookingTrend = analytics?.booking_trends.some(
    (item) => item.bookings > 0
  );
  const customRangeInvalid =
    period === 'custom' && startDate && endDate && startDate > endDate;
  const customRangeIncomplete =
    period === 'custom' && (!startDate || !endDate);

  const changePeriod = (event) => {
    setAnalytics(null);
    setError('');
    setLoading(true);
    setPeriod(event.target.value);
  };

  const changeCustomDate = (setter) => (event) => {
    setAnalytics(null);
    setError('');
    setLoading(true);
    setter(event.target.value);
  };

  const changeReportYear = (event) => {
    setAnalytics(null);
    setError('');
    setLoading(true);
    setReportYear(Number(event.target.value));
  };

  const refreshAnalytics = () => {
    setError('');
    setLoading(true);
    setRefreshVersion((version) => version + 1);
  };

  return (
    <section
      className="admin-dashboard"
      aria-busy={loading && !customRangeInvalid && !customRangeIncomplete}
      aria-labelledby="dashboard-welcome-title"
    >
      <header className="dashboard-welcome">
        <div>
          <p className="admin-eyebrow">BUSINESS ANALYTICS</p>
          <h2 id="dashboard-welcome-title">Welcome back</h2>
          <p className="admin-page-description">
            A clear view of revenue, customer activity, and wash operations.
          </p>
        </div>
        <button
          type="button"
          className="admin-secondary-button dashboard-refresh-button"
          onClick={refreshAnalytics}
          disabled={loading}
        >
          <RefreshCw size={16} className={loading ? 'admin-spinner' : ''} />
          Refresh
        </button>
      </header>

      <div className="dashboard-filterbar">
        <div className="dashboard-filter-period">
          <label htmlFor="dashboard-period">Reporting period</label>
          <select
            id="dashboard-period"
            className="admin-status-filter"
            value={period}
            onChange={changePeriod}
          >
            {periods.map((option) => (
              <option value={option.value} key={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        {period === 'custom' && (
          <div className="dashboard-custom-dates">
            <div>
              <label htmlFor="dashboard-start-date">From</label>
              <input
                id="dashboard-start-date"
                type="date"
                value={startDate}
                max={endDate || undefined}
                onChange={changeCustomDate(setStartDate)}
              />
            </div>
            <div>
              <label htmlFor="dashboard-end-date">To</label>
              <input
                id="dashboard-end-date"
                type="date"
                value={endDate}
                min={startDate || undefined}
                onChange={changeCustomDate(setEndDate)}
              />
            </div>
          </div>
        )}

        <p className="dashboard-filter-note">
          Revenue is counted by payment received date. Booking activity uses
          scheduled booking dates.
        </p>
      </div>

      {!customRangeInvalid && !customRangeIncomplete && error && (
        <div className="admin-alert admin-alert-error" role="alert">
          <AlertCircle size={18} />
          <span>{error}</span>
          <button
            type="button"
            onClick={refreshAnalytics}
          >
            Retry
          </button>
        </div>
      )}

      {customRangeInvalid || customRangeIncomplete ? (
        <div className="admin-panel dashboard-loading" role="status">
          {customRangeInvalid
            ? 'The start date must be on or before the end date.'
            : 'Choose both dates to load reporting data.'}
        </div>
      ) : loading ? (
        <div className="admin-panel dashboard-loading" role="status">
          <RefreshCw size={22} className="admin-spinner" aria-hidden="true" />
          <span>Loading business analytics...</span>
        </div>
      ) : analytics ? (
        <>
          <div className="dashboard-metrics-grid">
            <MetricCard
              label="Total Revenue"
              metric={analytics.summary.revenue}
              money
              caption="Successful payments received"
            />
            <MetricCard
              label="Total Bookings"
              metric={analytics.summary.bookings}
              caption="Bookings scheduled in this period"
            />
            <MetricCard
              label="Completed Washes"
              metric={analytics.summary.completed_washes}
              caption="Completed bookings in this period"
            />
            <MetricCard
              label="New Customers"
              metric={analytics.summary.new_customers}
              caption="Customer records created in this period"
            />
            <MetricCard
              label="Outstanding Balances"
              metric={analytics.summary.outstanding_balance}
              money
              inverse
              caption="Unpaid balances for completed washes"
            />
          </div>

          <section className="admin-panel dashboard-panel dashboard-revenue-panel">
            <div className="dashboard-panel-heading">
              <div>
                <p className="admin-eyebrow">PAYMENTS RECEIVED</p>
                <h3>Revenue Overview</h3>
                <p className="dashboard-panel-description">
                  Monthly successful payments, compared with the previous year.
                </p>
              </div>
              <label className="dashboard-year-filter">
                <span>Reporting year</span>
                <select
                  aria-label="Revenue comparison year"
                  className="admin-status-filter"
                  value={reportYear}
                  onChange={changeReportYear}
                >
                  {Array.from({ length: 10 }, (_, index) => currentYear - index).map(
                    (year) => (
                      <option value={year} key={year}>
                        {year}
                      </option>
                    )
                  )}
                </select>
              </label>
            </div>

            {hasRevenue ? (
              <Suspense
                fallback={
                  <div
                    className="dashboard-chart dashboard-revenue-chart dashboard-chart-loading"
                    role="status"
                  >
                    Loading revenue chart...
                  </div>
                }
              >
                <AdminDashboardCharts
                  type="revenue"
                  data={revenueChartData}
                  reportYear={reportYear}
                  formatMoney={formatMoney}
                  formatCompactNumber={formatCompactNumber}
                />
              </Suspense>
            ) : (
              <EmptyChart>
                No successful payments were recorded for {reportYear} or{' '}
                {reportYear - 1}.
              </EmptyChart>
            )}
          </section>

          <div className="dashboard-analytics-grid">
            <section className="admin-panel dashboard-panel">
              <div className="dashboard-panel-heading">
                <div>
                  <p className="admin-eyebrow">BOOKING ACTIVITY</p>
                  <h3>Booking Trends</h3>
                  <p className="dashboard-panel-description">
                    Bookings scheduled during the selected period.
                  </p>
                </div>
              </div>
              {hasBookingTrend ? (
                <Suspense
                  fallback={
                    <div
                      className="dashboard-chart dashboard-trend-chart dashboard-chart-loading"
                      role="status"
                    >
                      Loading booking chart...
                    </div>
                  }
                >
                  <AdminDashboardCharts
                    type="bookings"
                    data={bookingChartData}
                    formatCount={formatCount}
                  />
                </Suspense>
              ) : (
                <EmptyChart>No bookings in this reporting period.</EmptyChart>
              )}
            </section>

            <section className="admin-panel dashboard-panel">
              <div className="dashboard-panel-heading">
                <div>
                  <p className="admin-eyebrow">COLLECTION STATUS</p>
                  <h3>Payment Performance</h3>
                  <p className="dashboard-panel-description">
                    Current payment position for eligible bookings in this period.
                  </p>
                </div>
                <strong className="dashboard-panel-total">
                  {formatCount(paymentTotal)}
                  <span>bookings</span>
                </strong>
              </div>
              {paymentTotal > 0 ? (
                <DistributionList
                  items={analytics.payment_performance}
                  total={paymentTotal}
                  kind="payment"
                />
              ) : (
                <EmptyChart>No eligible bookings in this period.</EmptyChart>
              )}
            </section>
          </div>

          <div className="dashboard-analytics-grid">
            <section className="admin-panel dashboard-panel">
              <div className="dashboard-panel-heading">
                <div>
                  <p className="admin-eyebrow">SERVICE MIX</p>
                  <h3>Service Performance</h3>
                  <p className="dashboard-panel-description">
                    Revenue received and bookings by service.
                  </p>
                </div>
              </div>
              {analytics.service_performance.length > 0 ? (
                <div className="dashboard-service-list">
                  {analytics.service_performance.map((service) => (
                    <div className="dashboard-service-row" key={service.service_id}>
                      <div className="dashboard-service-info">
                        <strong>{service.service_name}</strong>
                        <span>
                          {service.vehicle_type} / {formatCount(service.bookings)}{' '}
                          bookings
                        </span>
                      </div>
                      <div className="dashboard-service-revenue">
                        <strong>{formatMoney(service.revenue)}</strong>
                        <div
                          className="dashboard-distribution-track"
                          aria-hidden="true"
                        >
                          <span
                            className="dashboard-distribution-fill service-revenue"
                            style={{
                              width:
                                maxServiceRevenue > 0
                                  ? `${(service.revenue / maxServiceRevenue) * 100}%`
                                  : '0%',
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyChart>No service bookings or received revenue in this period.</EmptyChart>
              )}
            </section>

            <section className="admin-panel dashboard-panel">
              <div className="dashboard-panel-heading">
                <div>
                  <p className="admin-eyebrow">OPERATIONS</p>
                  <h3>Booking Status</h3>
                  <p className="dashboard-panel-description">
                    Distribution of bookings scheduled in this period.
                  </p>
                </div>
                <strong className="dashboard-panel-total">
                  {formatCount(bookingTotal)}
                  <span>bookings</span>
                </strong>
              </div>
              {bookingTotal > 0 ? (
                <DistributionList
                  items={analytics.booking_statuses}
                  total={bookingTotal}
                  kind="status"
                />
              ) : (
                <EmptyChart>No bookings in this reporting period.</EmptyChart>
              )}
            </section>
          </div>

          <section className="dashboard-activity-section">
            <div className="dashboard-activity-heading">
              <div>
                <p className="admin-eyebrow">LATEST ACTIVITY</p>
                <h3>Business Activity</h3>
              </div>
              <Link to="/admin/bookings" className="dashboard-view-all">
                View all bookings
              </Link>
            </div>

            <div className="dashboard-activity-grid">
              <section className="admin-panel dashboard-panel dashboard-activity-panel">
                <div className="dashboard-panel-heading">
                  <div>
                    <h3>Recent Bookings</h3>
                    <p className="dashboard-panel-description">
                      Bookings created in the selected period.
                    </p>
                  </div>
                </div>
                {analytics.recent_bookings.length > 0 ? (
                  <div className="dashboard-activity-list">
                    {analytics.recent_bookings.map((booking) => (
                      <article
                        className="dashboard-activity-row"
                        key={booking.booking_id}
                      >
                        <div className="dashboard-activity-primary">
                          <strong>{booking.customer_name}</strong>
                          <span>
                            {booking.service_name} / {booking.vehicle_type}
                          </span>
                        </div>
                        <div className="dashboard-activity-date">
                          <strong>{formatDate(booking.booking_date)}</strong>
                          <span>{formatBookingTime(booking.booking_time)}</span>
                        </div>
                        <div className="dashboard-activity-value">
                          <strong>{formatMoney(booking.amount)}</strong>
                          <span
                            className={`dashboard-activity-status ${booking.status}`}
                          >
                            {booking.status.replace('_', ' ')}
                          </span>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <ActivityEmpty>
                    No bookings were created in this reporting period.
                  </ActivityEmpty>
                )}
              </section>

              <section className="admin-panel dashboard-panel dashboard-activity-panel">
                <div className="dashboard-panel-heading">
                  <div>
                    <h3>Recent Payments</h3>
                    <p className="dashboard-panel-description">
                      Successful payments received in the selected period.
                    </p>
                  </div>
                </div>
                {analytics.recent_payments.length > 0 ? (
                  <div className="dashboard-activity-list">
                    {analytics.recent_payments.map((payment) => (
                      <article
                        className="dashboard-activity-row"
                        key={payment.payment_id}
                      >
                        <div className="dashboard-activity-primary">
                          <strong>{payment.customer_name}</strong>
                          <span>
                            {payment.service_name} / {payment.vehicle_type}
                          </span>
                        </div>
                        <div className="dashboard-activity-date">
                          <strong>{formatDateTime(payment.paid_at)}</strong>
                          <span>Payment received</span>
                        </div>
                        <div className="dashboard-activity-value">
                          <strong>{formatMoney(payment.amount)}</strong>
                          <span className="dashboard-activity-status successful">
                            Successful
                          </span>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <ActivityEmpty>
                    No successful payments were received in this period.
                  </ActivityEmpty>
                )}
              </section>

              <section className="admin-panel dashboard-panel dashboard-activity-panel dashboard-upcoming-panel">
                <div className="dashboard-panel-heading">
                  <div>
                    <h3>Upcoming Bookings</h3>
                    <p className="dashboard-panel-description">
                      Next scheduled pending and confirmed washes.
                    </p>
                  </div>
                  <Link to="/admin/bookings" className="dashboard-view-all">
                    Manage bookings
                  </Link>
                </div>
                {analytics.upcoming_bookings.length > 0 ? (
                  <div className="dashboard-activity-list">
                    {analytics.upcoming_bookings.map((booking) => (
                      <article
                        className="dashboard-activity-row"
                        key={booking.booking_id}
                      >
                        <div className="dashboard-activity-primary">
                          <strong>{booking.customer_name}</strong>
                          <span>
                            {booking.service_name} / {booking.vehicle_type}
                          </span>
                        </div>
                        <div className="dashboard-activity-date">
                          <strong>{formatDate(booking.booking_date)}</strong>
                          <span>{formatBookingTime(booking.booking_time)}</span>
                        </div>
                        <div className="dashboard-activity-value">
                          <strong>{formatMoney(booking.amount)}</strong>
                          <span
                            className={`dashboard-activity-status ${booking.status}`}
                          >
                            {booking.status}
                          </span>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <ActivityEmpty>No upcoming bookings are scheduled.</ActivityEmpty>
                )}
              </section>
            </div>
          </section>
        </>
      ) : !error ? (
        <div className="admin-panel dashboard-loading" role="status">
          Dashboard analytics are not available.
        </div>
      ) : null}
    </section>
  );
}
