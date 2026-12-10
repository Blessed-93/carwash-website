import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export default function AdminDashboardCharts({
  type,
  data,
  reportYear,
  formatMoney,
  formatCompactNumber,
  formatCount,
}) {
  if (type === 'revenue') {
    return (
      <div className="dashboard-chart dashboard-revenue-chart">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 16, right: 12, bottom: 4, left: 8 }}>
            <CartesianGrid stroke="#e8e8e8" vertical={false} />
            <XAxis
              dataKey="label"
              tickLine={false}
              axisLine={false}
              tick={{ fill: '#242424', fontSize: 12 }}
            />
            <YAxis
              width={76}
              tickLine={false}
              axisLine={false}
              tick={{ fill: '#242424', fontSize: 11 }}
              tickFormatter={formatCompactNumber}
            />
            <Tooltip
              formatter={(value, name) => [formatMoney(value), name]}
              labelFormatter={(label) => `${label} ${reportYear}`}
              contentStyle={{
                color: '#171717',
                border: '1px solid #dedede',
                borderRadius: 8,
                boxShadow: '0 8px 24px rgba(0,0,0,.08)',
              }}
            />
            <Legend wrapperStyle={{ color: '#242424', fontSize: 12 }} />
            <Line
              type="monotone"
              dataKey="current_year"
              name={String(reportYear)}
              stroke="#2563eb"
              strokeWidth={3}
              dot={{ r: 3, fill: '#2563eb' }}
              activeDot={{ r: 5 }}
            />
            <Line
              type="monotone"
              dataKey="previous_year"
              name={String(reportYear - 1)}
              stroke="#94a3b8"
              strokeWidth={2}
              strokeDasharray="5 5"
              dot={{ r: 2, fill: '#94a3b8' }}
              activeDot={{ r: 4 }}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    );
  }

  return (
    <div className="dashboard-chart dashboard-trend-chart">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 12, right: 12, bottom: 4, left: 0 }}>
          <CartesianGrid stroke="#e8e8e8" vertical={false} />
          <XAxis
            dataKey="label"
            interval="preserveStartEnd"
            tickLine={false}
            axisLine={false}
            tick={{ fill: '#242424', fontSize: 11 }}
          />
          <YAxis
            allowDecimals={false}
            width={38}
            tickLine={false}
            axisLine={false}
            tick={{ fill: '#242424', fontSize: 11 }}
          />
          <Tooltip
            formatter={(value) => [formatCount(value), 'Bookings']}
            contentStyle={{
              color: '#171717',
              border: '1px solid #dedede',
              borderRadius: 8,
            }}
          />
          <Line
            type="monotone"
            dataKey="bookings"
            name="Bookings"
            stroke="#2563eb"
            strokeWidth={2.5}
            dot={{ r: 3, fill: '#2563eb' }}
            activeDot={{ r: 5 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
