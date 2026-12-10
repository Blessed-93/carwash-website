
const express = require('express');
const cors = require('cors');
const session = require('express-session');
const pgSession = require('connect-pg-simple')(session);
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
require('dotenv').config();

const pool = require('./config/db');

const app = express();
const PORT = process.env.PORT || 5000;

// Business settings
const TIME_ZONE = 'Africa/Nairobi';
const OPEN_TIME = '08:30';
const CLOSE_TIME = '19:30';

// Middleware
// Security headers
app.use(helmet());

// Allow requests from the frontend
app.use(
  cors({
    origin: process.env.CLIENT_URL || 'http://localhost:5173',
    credentials: true,
  })
);

// Parse JSON request bodies
app.use(express.json());

// PostgreSQL-backed administrator sessions
app.use(
  session({
    store: new pgSession({
      pool,
      tableName: 'admin_sessions',
      createTableIfMissing: true,
    }),
    name: 'express_car_wash_sid',
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 1000 * 60 * 60 * 8,
    },
  })
);


// Limit repeated administrator login attempts.
const adminLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {
    status: 'error',
    message: 'Too many login attempts. Please try again later.',
  },
});

// Protect administrator-only routes.
function requireAdmin(req, res, next) {
  if (!req.session || !req.session.adminId) {
    return res.status(401).json({
      status: 'error',
      message: 'Please log in to access this resource.',
    });
  }

  next();
}



// Get current date and time in Kenya
function getKenyaDateTime() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());

  const values = {};

  for (const part of parts) {
    if (part.type !== 'literal') {
      values[part.type] = part.value;
    }
  }

  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}`,
  };
}


// Administrator login
app.post('/api/admin/login', adminLoginLimiter, async (req, res, next) => {
  const { email, password } = req.body;

  // Validate the submitted credentials.
  if (
    typeof email !== 'string' ||
    !email.trim() ||
    typeof password !== 'string' ||
    !password
  ) {
    return res.status(400).json({
      status: 'error',
      message: 'Email and password are required.',
    });
  }

  try {
    const normalizedEmail = email.trim().toLowerCase();

    // Find the active administrator account.
    const result = await pool.query(
      `SELECT admin_id, full_name, email, password_hash
       FROM admin_users
       WHERE email = $1
         AND is_active = TRUE
       LIMIT 1`,
      [normalizedEmail]
    );

    const bcrypt = require('bcrypt');

    // Use a generic message to avoid revealing whether an email exists.
    if (
      result.rows.length === 0 ||
      !(await bcrypt.compare(
        password,
        result.rows[0].password_hash
      ))
    ) {
      return res.status(401).json({
        status: 'error',
        message: 'Invalid email or password.',
      });
    }

    const admin = result.rows[0];

    // Regenerate the session after authentication to prevent
    // session fixation.
    req.session.regenerate((sessionError) => {
      if (sessionError) {
        return next(sessionError);
      }

      req.session.adminId = admin.admin_id;

      req.session.save((saveError) => {
        if (saveError) {
          return next(saveError);
        }

        return res.status(200).json({
          status: 'success',
          message: 'Login successful.',
          admin: {
            id: admin.admin_id,
            fullName: admin.full_name,
            email: admin.email,
          },
        });
      });
    });
  } catch (error) {
    console.error('Administrator login failed:', error.message);

    return res.status(500).json({
      status: 'error',
      message: 'Unable to log in right now. Please try again.',
    });
  }
});


// Check whether the administrator is logged in.
app.get('/api/admin/me', requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT admin_id, full_name, email
       FROM admin_users
       WHERE admin_id = $1
         AND is_active = TRUE
       LIMIT 1`,
      [req.session.adminId]
    );

    if (result.rows.length === 0) {
      return req.session.destroy(() => {
        res.clearCookie('express_car_wash_sid', {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'lax',
        });

        return res.status(401).json({
          status: 'error',
          message: 'Administrator account is unavailable. Please log in again.',
        });
      });
    }

    const admin = result.rows[0];

    return res.json({
      status: 'success',
      admin: {
        id: admin.admin_id,
        fullName: admin.full_name,
        email: admin.email,
      },
    });
  } catch (error) {
    console.error('Administrator session check failed:', error.message);

    return res.status(500).json({
      status: 'error',
      message: 'Unable to verify your session.',
    });
  }
});

// Administrator logout.
app.post('/api/admin/logout', requireAdmin, (req, res, next) => {
  req.session.destroy((error) => {
    if (error) {
      console.error('Administrator logout failed:', error.message);

      return next(error);
    }

    res.clearCookie('express_car_wash_sid', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
    });

    return res.json({
      status: 'success',
      message: 'Logged out successfully.',
    });
  });
});



// Get bookings for the authenticated administrator,
// including total payments received and outstanding balances.
app.get('/api/admin/bookings', requireAdmin, async (req, res) => {
  try {
    const { date, status, search } = req.query;

    // Validate optional date filter.
    if (
      date !== undefined &&
      (typeof date !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date))
    ) {
      return res.status(400).json({
        status: 'error',
        message: 'Please provide a valid date in YYYY-MM-DD format.',
      });
    }

    // Validate optional booking status filter.
    const allowedStatuses = [
      'pending',
      'confirmed',
      'completed',
      'cancelled',
      'no_show',
    ];

    if (
      status !== undefined &&
      (typeof status !== 'string' ||
        !allowedStatuses.includes(status.toLowerCase()))
    ) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid booking status filter.',
      });
    }

    // Validate optional search filter.
    if (
      search !== undefined &&
      (typeof search !== 'string' || search.trim().length > 100)
    ) {
      return res.status(400).json({
        status: 'error',
        message: 'Search must be 100 characters or fewer.',
      });
    }

    const conditions = [];
    const values = [];

    if (date) {
      values.push(date);
      conditions.push(`b.booking_date = $${values.length}::date`);
    }

    if (status) {
      values.push(status.toLowerCase());
      conditions.push(`LOWER(b.status) = $${values.length}`);
    }

    if (search && search.trim()) {
      values.push(`%${search.trim()}%`);
      const searchParameter = `$${values.length}`;

      conditions.push(`(
        c.full_name ILIKE ${searchParameter}
        OR c.phone ILIKE ${searchParameter}
        OR s.service_name ILIKE ${searchParameter}
        OR s.vehicle_type ILIKE ${searchParameter}
      )`);
    }

    const whereClause = conditions.length
      ? `WHERE ${conditions.join(' AND ')}`
      : '';

    const result = await pool.query(
      `SELECT
         b.booking_id,
         b.booking_date,
         b.booking_time,
         b.status,
         b.amount,
         b.notes,
         b.created_at,

         c.full_name AS customer_name,
         c.phone AS customer_phone,

         s.vehicle_type,
         s.service_name,

         COALESCE(p.total_paid, 0)::numeric AS total_paid,

         GREATEST(
           ROUND(
             (b.amount - COALESCE(p.total_paid, 0))::numeric,
             2
           ),
           0
         ) AS remaining_balance,

         CASE
           WHEN GREATEST(
             ROUND(
               (b.amount - COALESCE(p.total_paid, 0))::numeric,
               2
             ),
             0
           ) = 0
           THEN 'paid'

           WHEN COALESCE(p.total_paid, 0) > 0
           THEN 'partially_paid'

           ELSE 'unpaid'
         END AS payment_status

       FROM bookings b

       INNER JOIN customers c
         ON b.customer_id = c.customer_id

       INNER JOIN services s
         ON b.service_id = s.service_id

       LEFT JOIN (
         SELECT
           booking_id,
           SUM(amount) AS total_paid
         FROM payments
         WHERE LOWER(status) = 'successful'
           AND paid_at IS NOT NULL
         GROUP BY booking_id
       ) p
         ON p.booking_id = b.booking_id

       ${whereClause}

       ORDER BY
         b.booking_date DESC,
         b.booking_time DESC,
         b.booking_id DESC

       LIMIT 200`,
      values
    );

    return res.json({
      status: 'success',
      count: result.rows.length,
      bookings: result.rows,
    });
  } catch (error) {
    console.error('Error fetching admin bookings:', error.message);

    return res.status(500).json({
      status: 'error',
      message: 'Unable to retrieve bookings.',
    });
  }
});



// Update a booking's status and record its history.
// Administrator access required.
app.patch(
  '/api/admin/bookings/:id/status',
  requireAdmin,
  async (req, res) => {
    const bookingId = Number(req.params.id);
    const { status } = req.body;

    if (!Number.isSafeInteger(bookingId) || bookingId <= 0) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid booking ID.',
      });
    }

    const allowedStatuses = [
      'pending',
      'confirmed',
      'completed',
      'cancelled',
      'no_show',
    ];

    if (
      typeof status !== 'string' ||
      !allowedStatuses.includes(status.toLowerCase())
    ) {
      return res.status(400).json({
        status: 'error',
        message: 'Please provide a valid booking status.',
      });
    }

    const newStatus = status.toLowerCase();
    let client;
    let transactionStarted = false;

    try {
      client = await pool.connect();

      await client.query('BEGIN');
      transactionStarted = true;

      // Lock the booking so concurrent updates cannot overwrite each other.
      const bookingResult = await client.query(
        `SELECT booking_id, booking_date, booking_time, status, amount
         FROM bookings
         WHERE booking_id = $1
         FOR UPDATE`,
        [bookingId]
      );

      if (bookingResult.rows.length === 0) {
        await client.query('ROLLBACK');
        transactionStarted = false;

        return res.status(404).json({
          status: 'error',
          message: 'Booking not found.',
        });
      }

      const booking = bookingResult.rows[0];
      const oldStatus = String(booking.status).toLowerCase();

      // Do not allow a no-show status before the appointment time.
      if (newStatus === 'no_show') {
        const appointmentResult = await client.query(
          `SELECT
             ($1::date + $2::time)
             <= (CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Nairobi')
             AS appointment_has_passed`,
          [booking.booking_date, booking.booking_time]
        );

        if (!appointmentResult.rows[0].appointment_has_passed) {
          await client.query('ROLLBACK');
          transactionStarted = false;

          return res.status(400).json({
            status: 'error',
            message: 'A booking cannot be marked as a no-show before its scheduled time.',
          });
        }
      }

      // Avoid unnecessary updates and duplicate history entries.
      if (oldStatus === newStatus) {
        await client.query('COMMIT');
        transactionStarted = false;

        return res.json({
          status: 'success',
          message: 'The booking already has this status.',
          booking,
        });
      }

      // Update the booking.
      const updateResult = await client.query(
        `UPDATE bookings
         SET status = $1
         WHERE booking_id = $2
         RETURNING
           booking_id,
           booking_date,
           booking_time,
           status,
           amount`,
        [newStatus, bookingId]
      );

      // Record the change in the same transaction.
      await client.query(
        `INSERT INTO booking_status_history
           (booking_id, old_status, new_status)
         VALUES ($1, $2, $3)`,
        [bookingId, oldStatus, newStatus]
      );

      await client.query('COMMIT');
      transactionStarted = false;

      return res.json({
        status: 'success',
        message: 'Booking status updated successfully.',
        booking: updateResult.rows[0],
      });
    } catch (error) {
      if (client && transactionStarted) {
        await client.query('ROLLBACK').catch(() => {});
      }

      console.error('Error updating booking status:', error.message);

      return res.status(500).json({
        status: 'error',
        message: 'Unable to update the booking status.',
      });
    } finally {
      if (client) {
        client.release();
      }
    }
  }
);


// Record a payment received by the business.
// Administrator access required.
app.post(
  '/api/admin/bookings/:id/payments',
  requireAdmin,
  async (req, res) => {
    const bookingId = Number(req.params.id);
    const { amount, payment_method, transaction_reference } = req.body;

    if (!Number.isSafeInteger(bookingId) || bookingId <= 0) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid booking ID.',
      });
    }

    // Accept a positive amount with no more than two decimal places.
    const amountString = String(amount ?? '');

    if (
      !/^\d+(\.\d{1,2})?$/.test(amountString) ||
      !Number.isFinite(Number(amountString)) ||
      Number(amountString) <= 0
    ) {
      return res.status(400).json({
        status: 'error',
        message: 'Enter a valid payment amount greater than zero.',
      });
    }

    const paymentAmount = Number(amountString);
    const allowedMethods = ['cash', 'mpesa', 'card', 'other'];

    if (
      typeof payment_method !== 'string' ||
      !allowedMethods.includes(payment_method.toLowerCase())
    ) {
      return res.status(400).json({
        status: 'error',
        message: 'Choose cash, M-PESA, card, or other.',
      });
    }

    const method = payment_method.toLowerCase();

    const reference =
      transaction_reference == null
        ? null
        : String(transaction_reference).trim() || null;

    if (reference && reference.length > 100) {
      return res.status(400).json({
        status: 'error',
        message: 'Transaction reference cannot exceed 100 characters.',
      });
    }

    let client;
    let transactionStarted = false;

    try {
      client = await pool.connect();

      await client.query('BEGIN');
      transactionStarted = true;

      // Lock the booking to prevent concurrent payment over-recording.
      const bookingResult = await client.query(
        `SELECT booking_id, amount, status
         FROM bookings
         WHERE booking_id = $1
         FOR UPDATE`,
        [bookingId]
      );

      if (bookingResult.rows.length === 0) {
        await client.query('ROLLBACK');
        transactionStarted = false;

        return res.status(404).json({
          status: 'error',
          message: 'Booking not found.',
        });
      }

      const booking = bookingResult.rows[0];
      const bookingStatus = String(booking.status).toLowerCase();

      if (['cancelled', 'no_show'].includes(bookingStatus)) {
        await client.query('ROLLBACK');
        transactionStarted = false;

        return res.status(400).json({
          status: 'error',
          message:
            'Payments cannot be recorded for cancelled or no-show bookings.',
        });
      }

      // Only successful payments with a paid_at timestamp count as received.
      const totalsResult = await client.query(
        `SELECT COALESCE(SUM(amount), 0) AS total_paid
         FROM payments
         WHERE booking_id = $1
           AND LOWER(status) = 'successful'
           AND paid_at IS NOT NULL`,
        [bookingId]
      );

      const bookingAmount = Number(booking.amount);
const totalPaid = Number(totalsResult.rows[0].total_paid);

const remainingBalance = Math.max(
  0,
  Math.round((bookingAmount - totalPaid) * 100) / 100
);

// Reject payments when the booking has already been fully paid.
if (remainingBalance <= 0) {
  await client.query('ROLLBACK');
  transactionStarted = false;

  return res.status(400).json({
    status: 'error',
    message: 'This booking has already been fully paid.',
    booking_amount: bookingAmount,
    total_paid: totalPaid,
    remaining_balance: 0,
  });
}

// Reject payments exceeding the outstanding balance.
if (paymentAmount > remainingBalance) {
  await client.query('ROLLBACK');
  transactionStarted = false;

  return res.status(400).json({
    status: 'error',
    message: 'Payment exceeds the remaining balance.',
    booking_amount: bookingAmount,
    total_paid: totalPaid,
    remaining_balance: remainingBalance,
  });
}

      // Record money the owner has confirmed receiving.
      const paymentResult = await client.query(
        `INSERT INTO payments (
           booking_id,
           amount,
           payment_method,
           transaction_reference,
           status,
           paid_at,
           created_at
         )
         VALUES (
           $1, $2, $3, $4,
           'successful',
           CURRENT_TIMESTAMP,
           CURRENT_TIMESTAMP
         )
         RETURNING
           payment_id,
           booking_id,
           amount,
           payment_method,
           transaction_reference,
           status,
           paid_at`,
        [bookingId, paymentAmount, method, reference]
      );

      const updatedTotal = totalPaid + paymentAmount;
      const updatedBalance = Math.max(0, bookingAmount - updatedTotal);

      await client.query('COMMIT');
      transactionStarted = false;

      return res.status(201).json({
        status: 'success',
        message: 'Payment recorded successfully.',
        payment: paymentResult.rows[0],
        booking_amount: bookingAmount,
        total_paid: updatedTotal,
        remaining_balance: updatedBalance,
        payment_status:
          updatedBalance <= 0.000001
            ? 'paid'
            : 'partially_paid',
      });
    } catch (error) {
      if (client && transactionStarted) {
        await client.query('ROLLBACK').catch(() => {});
      }

      console.error('Error recording payment:', error.message);

      return res.status(500).json({
        status: 'error',
        message: 'Unable to record the payment.',
      });
    } finally {
      if (client) {
        client.release();
      }
    }
  }
);




// Get dashboard statistics and financial metrics.
// Administrator access required.
app.get('/api/admin/dashboard-stats', requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(`
      WITH booking_stats AS (
        SELECT
          COUNT(*)::INTEGER AS total_bookings,

          COUNT(*) FILTER (
            WHERE LOWER(status) = 'pending'
          )::INTEGER AS pending_bookings,

          COUNT(*) FILTER (
            WHERE LOWER(status) = 'confirmed'
          )::INTEGER AS confirmed_bookings,

          COUNT(*) FILTER (
            WHERE LOWER(status) = 'completed'
          )::INTEGER AS completed_bookings,

          COUNT(*) FILTER (
            WHERE LOWER(status) = 'cancelled'
          )::INTEGER AS cancelled_bookings,

          COUNT(*) FILTER (
            WHERE LOWER(status) = 'no_show'
          )::INTEGER AS no_show_bookings,

          COUNT(*) FILTER (
            WHERE booking_date =
              (CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Nairobi')::DATE
          )::INTEGER AS todays_bookings,

          COALESCE(
            SUM(amount) FILTER (
              WHERE LOWER(status) <> 'cancelled'
            ),
            0
          ) AS potential_revenue,

          COALESCE(
            SUM(amount) FILTER (
              WHERE LOWER(status) = 'no_show'
            ),
            0
          ) AS estimated_no_show_loss,

          COALESCE(
            SUM(amount) FILTER (
              WHERE LOWER(status) = 'completed'
            ),
            0
          ) AS completed_service_value,

          COALESCE(
            SUM(amount) FILTER (
              WHERE booking_date =
                (CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Nairobi')::DATE
                AND LOWER(status) <> 'cancelled'
            ),
            0
          ) AS todays_potential_revenue

        FROM bookings
      ),

      payment_stats AS (
        SELECT
          COALESCE(
            SUM(amount),
            0
          ) AS actual_revenue,

          COALESCE(
            SUM(amount) FILTER (
              WHERE (paid_at AT TIME ZONE 'Africa/Nairobi')::DATE =
                (CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Nairobi')::DATE
            ),
            0
          ) AS todays_revenue,

          COALESCE(
            SUM(amount) FILTER (
              WHERE paid_at >=
                DATE_TRUNC(
                  'month',
                  CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Nairobi'
                ) AT TIME ZONE 'Africa/Nairobi'
                AND paid_at <
                (
                  DATE_TRUNC(
                    'month',
                    CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Nairobi'
                  ) + INTERVAL '1 month'
                ) AT TIME ZONE 'Africa/Nairobi'
            ),
            0
          ) AS monthly_revenue

        FROM payments
        WHERE LOWER(status) = 'successful'
          AND paid_at IS NOT NULL
      ),

      outstanding_stats AS (
        SELECT
          COALESCE(
            SUM(
              GREATEST(
                b.amount - COALESCE(p.total_paid, 0),
                0
              )
            ),
            0
          ) AS unpaid_completed_services

        FROM bookings b

        LEFT JOIN (
          SELECT
            booking_id,
            SUM(amount) AS total_paid
          FROM payments
          WHERE LOWER(status) = 'successful'
            AND paid_at IS NOT NULL
          GROUP BY booking_id
        ) p ON p.booking_id = b.booking_id

        WHERE LOWER(b.status) = 'completed'
      )

      SELECT
        bs.*,
        ps.actual_revenue,
        ps.todays_revenue,
        ps.monthly_revenue,
        os.unpaid_completed_services

      FROM booking_stats bs
      CROSS JOIN payment_stats ps
      CROSS JOIN outstanding_stats os
    `);

    return res.json({
      status: 'success',
      stats: result.rows[0],
    });

  } catch (error) {
    console.error(
      'Error fetching dashboard statistics:',
      error.message
    );

    return res.status(500).json({
      status: 'error',
      message: 'Unable to retrieve dashboard statistics.',
    });
  }
});

function isValidDashboardDate(value) {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number(value.slice(0, 4)) >= 1900 &&
    Number.isFinite(Date.parse(`${value}T00:00:00.000Z`)) &&
    new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value
  );
}

function shiftDashboardDate(value, offset) {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function shiftDashboardMonth(value, monthOffset) {
  const date = new Date(`${value}T00:00:00.000Z`);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + monthOffset);

  const lastDay = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)
  ).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));

  return date.toISOString().slice(0, 10);
}

function getDashboardDateRange(query) {
  const period = query.period ?? 'month';
  const today = getKenyaDateTime().date;
  const currentYear = Number(today.slice(0, 4));
  const year =
    query.year === undefined ? currentYear : Number(query.year);

  if (
    typeof period !== 'string' ||
    !['today', 'week', 'month', 'year', 'custom'].includes(period)
  ) {
    return { error: 'Choose a valid dashboard reporting period.' };
  }

  if (
    query.year !== undefined &&
    (!/^\d{4}$/.test(String(query.year)) ||
      !Number.isInteger(year) ||
      year < 1900 ||
      year > currentYear + 1)
  ) {
    return { error: 'Choose a valid reporting year.' };
  }

  let startDate;
  let endDate = today;

  if (period === 'today') {
    startDate = today;
  } else if (period === 'week') {
    const weekday = new Date(`${today}T00:00:00.000Z`).getUTCDay();
    startDate = shiftDashboardDate(today, -((weekday + 6) % 7));
  } else if (period === 'month') {
    startDate = `${today.slice(0, 7)}-01`;
  } else if (period === 'year') {
    startDate = `${today.slice(0, 4)}-01-01`;
  } else {
    const { startDate: customStart, endDate: customEnd } = query;

    if (!isValidDashboardDate(customStart) || !isValidDashboardDate(customEnd)) {
      return {
        error: 'Provide valid custom start and end dates in YYYY-MM-DD format.',
      };
    }

    if (customStart > customEnd) {
      return { error: 'The custom start date must be on or before the end date.' };
    }

    startDate = customStart;
    endDate = customEnd;
  }

  const periodLength =
    Math.round(
      (Date.parse(`${endDate}T00:00:00.000Z`) -
        Date.parse(`${startDate}T00:00:00.000Z`)) /
        86400000
    ) + 1;
  let previousStartDate;
  let previousEndDate;

  if (period === 'today') {
    previousStartDate = shiftDashboardDate(startDate, -1);
    previousEndDate = previousStartDate;
  } else if (period === 'week') {
    previousStartDate = shiftDashboardDate(startDate, -7);
    previousEndDate = shiftDashboardDate(endDate, -7);
  } else if (period === 'month') {
    previousStartDate = shiftDashboardMonth(startDate, -1);
    previousEndDate = shiftDashboardMonth(endDate, -1);
  } else if (period === 'year') {
    previousStartDate = shiftDashboardMonth(startDate, -12);
    previousEndDate = shiftDashboardMonth(endDate, -12);
  } else {
    previousEndDate = shiftDashboardDate(startDate, -1);
    previousStartDate = shiftDashboardDate(
      previousEndDate,
      -(periodLength - 1)
    );
  }

  return {
    period,
    startDate,
    endDate,
    previousStartDate,
    previousEndDate,
    year,
    periodLength,
  };
}

function getDashboardChange(current, previous) {
  if (previous === 0) {
    return current === 0 ? 0 : null;
  }

  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}

// Aggregated dashboard analytics. Existing dashboard-stats response stays intact.
app.get('/api/admin/dashboard-analytics', requireAdmin, async (req, res) => {
  const dateRange = getDashboardDateRange(req.query);

  if (dateRange.error) {
    return res.status(400).json({
      status: 'error',
      message: dateRange.error,
    });
  }

  const {
    period,
    startDate,
    endDate,
    previousStartDate,
    previousEndDate,
    year,
    periodLength,
  } = dateRange;
  const dailyBookingTrend = periodLength <= 31;

  try {
    const [
      summaryResult,
      monthlyRevenueResult,
      bookingTrendResult,
      paymentPerformanceResult,
      servicePerformanceResult,
      bookingStatusResult,
      recentBookingsResult,
      recentPaymentsResult,
      upcomingBookingsResult,
    ] = await Promise.all([
      pool.query(
        `
          WITH periods AS (
            SELECT
              'current'::text AS period,
              $1::date AS start_date,
              $2::date AS end_date
            UNION ALL
            SELECT
              'previous',
              $3::date,
              $4::date
          ),
          paid_by_booking AS (
            SELECT booking_id, SUM(amount) AS total_paid
            FROM payments
            WHERE LOWER(status) = 'successful'
              AND paid_at IS NOT NULL
            GROUP BY booking_id
          ),
          booking_metrics AS (
            SELECT
              ranges.period,
              COUNT(b.booking_id)::integer AS bookings,
              COUNT(b.booking_id) FILTER (
                WHERE LOWER(b.status) = 'completed'
              )::integer AS completed_washes,
              COALESCE(
                SUM(
                  GREATEST(
                    b.amount - COALESCE(paid.total_paid, 0),
                    0
                  )
                ) FILTER (WHERE LOWER(b.status) = 'completed'),
                0
              ) AS outstanding_balance
            FROM periods ranges
            LEFT JOIN bookings b
              ON b.booking_date BETWEEN ranges.start_date AND ranges.end_date
            LEFT JOIN paid_by_booking paid
              ON paid.booking_id = b.booking_id
            GROUP BY ranges.period
          ),
          revenue_metrics AS (
            SELECT
              ranges.period,
              COALESCE(SUM(payment.amount), 0) AS revenue
            FROM periods ranges
            LEFT JOIN payments payment
              ON LOWER(payment.status) = 'successful'
              AND payment.paid_at IS NOT NULL
              AND payment.paid_at >= (
                ranges.start_date::timestamp AT TIME ZONE 'Africa/Nairobi'
              )
              AND payment.paid_at < (
                (ranges.end_date + 1)::timestamp AT TIME ZONE 'Africa/Nairobi'
              )
            GROUP BY ranges.period
          ),
          customer_metrics AS (
            SELECT
              ranges.period,
              COUNT(customer.customer_id)::integer AS new_customers
            FROM periods ranges
            LEFT JOIN customers customer
              ON customer.created_at >= (
                ranges.start_date::timestamp AT TIME ZONE 'Africa/Nairobi'
              )
              AND customer.created_at < (
                (ranges.end_date + 1)::timestamp AT TIME ZONE 'Africa/Nairobi'
              )
            GROUP BY ranges.period
          )
          SELECT
            ranges.period,
            booking_metrics.bookings,
            booking_metrics.completed_washes,
            booking_metrics.outstanding_balance,
            revenue_metrics.revenue,
            customer_metrics.new_customers
          FROM periods ranges
          INNER JOIN booking_metrics
            ON booking_metrics.period = ranges.period
          INNER JOIN revenue_metrics
            ON revenue_metrics.period = ranges.period
          INNER JOIN customer_metrics
            ON customer_metrics.period = ranges.period
        `,
        [startDate, endDate, previousStartDate, previousEndDate]
      ),
      pool.query(
        `
          SELECT
            EXTRACT(
              MONTH FROM paid_at AT TIME ZONE 'Africa/Nairobi'
            )::integer AS month,
            EXTRACT(
              YEAR FROM paid_at AT TIME ZONE 'Africa/Nairobi'
            )::integer AS year,
            SUM(amount) AS revenue
          FROM payments
          WHERE LOWER(status) = 'successful'
            AND paid_at IS NOT NULL
            AND paid_at >= (
              make_date($1::integer - 1, 1, 1)::timestamp
              AT TIME ZONE 'Africa/Nairobi'
            )
            AND paid_at < (
              make_date($1::integer + 1, 1, 1)::timestamp
              AT TIME ZONE 'Africa/Nairobi'
            )
          GROUP BY year, month
          ORDER BY year, month
        `,
        [year]
      ),
      pool.query(
        `
          SELECT
            CASE
              WHEN $3::boolean THEN booking_date
              ELSE DATE_TRUNC('month', booking_date)::date
            END AS bucket,
            COUNT(*)::integer AS bookings
          FROM bookings
          WHERE booking_date BETWEEN $1::date AND $2::date
          GROUP BY bucket
          ORDER BY bucket
        `,
        [startDate, endDate, dailyBookingTrend]
      ),
      pool.query(
        `
          WITH paid_by_booking AS (
            SELECT booking_id, SUM(amount) AS total_paid
            FROM payments
            WHERE LOWER(status) = 'successful'
              AND paid_at IS NOT NULL
            GROUP BY booking_id
          ),
          classified_bookings AS (
            SELECT
              CASE
                WHEN COALESCE(paid.total_paid, 0) >= b.amount
                  THEN 'fully_paid'
                WHEN COALESCE(paid.total_paid, 0) > 0
                  THEN 'partially_paid'
                ELSE 'unpaid'
              END AS payment_status
            FROM bookings b
            LEFT JOIN paid_by_booking paid
              ON paid.booking_id = b.booking_id
            WHERE b.booking_date BETWEEN $1::date AND $2::date
              AND LOWER(b.status) NOT IN ('cancelled', 'no_show')
          )
          SELECT payment_status, COUNT(*)::integer AS bookings
          FROM classified_bookings
          GROUP BY payment_status
        `,
        [startDate, endDate]
      ),
      pool.query(
        `
          WITH service_bookings AS (
            SELECT service_id, COUNT(*)::integer AS bookings
            FROM bookings
            WHERE booking_date BETWEEN $1::date AND $2::date
            GROUP BY service_id
          ),
          service_revenue AS (
            SELECT b.service_id, SUM(payment.amount) AS revenue
            FROM payments payment
            INNER JOIN bookings b
              ON b.booking_id = payment.booking_id
            WHERE LOWER(payment.status) = 'successful'
              AND payment.paid_at IS NOT NULL
              AND payment.paid_at >= (
                $1::date::timestamp AT TIME ZONE 'Africa/Nairobi'
              )
              AND payment.paid_at < (
                ($2::date + 1)::timestamp AT TIME ZONE 'Africa/Nairobi'
              )
            GROUP BY b.service_id
          ),
          top_revenue AS (
            SELECT service_id
            FROM service_revenue
            ORDER BY revenue DESC
            LIMIT 5
          ),
          top_bookings AS (
            SELECT service_id
            FROM service_bookings
            ORDER BY bookings DESC
            LIMIT 5
          ),
          selected_services AS (
            SELECT service_id FROM top_revenue
            UNION
            SELECT service_id FROM top_bookings
          )
          SELECT
            service.service_id,
            service.service_name,
            service.vehicle_type,
            COALESCE(service_bookings.bookings, 0)::integer AS bookings,
            COALESCE(service_revenue.revenue, 0) AS revenue
          FROM selected_services selected
          INNER JOIN services service
            ON service.service_id = selected.service_id
          LEFT JOIN service_bookings
            ON service_bookings.service_id = service.service_id
          LEFT JOIN service_revenue
            ON service_revenue.service_id = service.service_id
          ORDER BY revenue DESC, bookings DESC, service.service_name
        `,
        [startDate, endDate]
      ),
      pool.query(
        `
          SELECT LOWER(status) AS status, COUNT(*)::integer AS bookings
          FROM bookings
          WHERE booking_date BETWEEN $1::date AND $2::date
          GROUP BY LOWER(status)
        `,
        [startDate, endDate]
      ),
      pool.query(
        `
          SELECT
            b.booking_id,
            b.booking_date,
            b.booking_time,
            b.amount,
            LOWER(b.status) AS status,
            c.full_name AS customer_name,
            service.service_name,
            service.vehicle_type
          FROM bookings b
          INNER JOIN customers c
            ON c.customer_id = b.customer_id
          INNER JOIN services service
            ON service.service_id = b.service_id
          WHERE b.created_at >= (
            $1::date::timestamp AT TIME ZONE 'Africa/Nairobi'
          )
            AND b.created_at < (
              ($2::date + 1)::timestamp AT TIME ZONE 'Africa/Nairobi'
            )
          ORDER BY b.created_at DESC, b.booking_id DESC
          LIMIT 6
        `,
        [startDate, endDate]
      ),
      pool.query(
        `
          SELECT
            payment.payment_id,
            payment.amount,
            payment.paid_at,
            customer.full_name AS customer_name,
            service.service_name,
            service.vehicle_type
          FROM payments payment
          INNER JOIN bookings b
            ON b.booking_id = payment.booking_id
          INNER JOIN customers customer
            ON customer.customer_id = b.customer_id
          INNER JOIN services service
            ON service.service_id = b.service_id
          WHERE LOWER(payment.status) = 'successful'
            AND payment.paid_at IS NOT NULL
            AND payment.paid_at >= (
              $1::date::timestamp AT TIME ZONE 'Africa/Nairobi'
            )
            AND payment.paid_at < (
              ($2::date + 1)::timestamp AT TIME ZONE 'Africa/Nairobi'
            )
          ORDER BY payment.paid_at DESC, payment.payment_id DESC
          LIMIT 6
        `,
        [startDate, endDate]
      ),
      pool.query(
        `
          SELECT
            b.booking_id,
            b.booking_date,
            b.booking_time,
            b.amount,
            LOWER(b.status) AS status,
            customer.full_name AS customer_name,
            service.service_name,
            service.vehicle_type
          FROM bookings b
          INNER JOIN customers customer
            ON customer.customer_id = b.customer_id
          INNER JOIN services service
            ON service.service_id = b.service_id
          WHERE b.booking_date >= $1::date
            AND LOWER(b.status) IN ('pending', 'confirmed')
          ORDER BY b.booking_date, b.booking_time, b.booking_id
          LIMIT 5
        `,
        [getKenyaDateTime().date]
      ),
    ]);

    const summaryRows = new Map(
      summaryResult.rows.map((row) => [row.period, row])
    );
    const current = summaryRows.get('current');
    const previous = summaryRows.get('previous');
    const summaryFields = [
      ['revenue', 'revenue'],
      ['bookings', 'bookings'],
      ['completed_washes', 'completed_washes'],
      ['new_customers', 'new_customers'],
      ['outstanding_balance', 'outstanding_balance'],
    ];
    const summary = Object.fromEntries(
      summaryFields.map(([key, column]) => {
        const currentValue = Number(current[column]);
        const previousValue = Number(previous[column]);

        return [
          key,
          {
            current: currentValue,
            previous: previousValue,
            change_percent: getDashboardChange(currentValue, previousValue),
          },
        ];
      })
    );

    const revenueByMonth = new Map(
      monthlyRevenueResult.rows.map((row) => [
        `${row.year}-${row.month}`,
        Number(row.revenue),
      ])
    );
    const monthlyRevenue = Array.from({ length: 12 }, (_, index) => {
      const month = index + 1;

      return {
        month,
        current_year: revenueByMonth.get(`${year}-${month}`) ?? 0,
        previous_year: revenueByMonth.get(`${year - 1}-${month}`) ?? 0,
      };
    });

    const bookingTrendByDate = new Map(
      bookingTrendResult.rows.map((row) => [
        row.bucket.toISOString
          ? row.bucket.toISOString().slice(0, 10)
          : String(row.bucket).slice(0, 10),
        Number(row.bookings),
      ])
    );
    const bookingTrends = [];
    let trendDate = dailyBookingTrend
      ? startDate
      : `${startDate.slice(0, 7)}-01`;
    const lastTrendDate = dailyBookingTrend
      ? endDate
      : `${endDate.slice(0, 7)}-01`;

    while (trendDate <= lastTrendDate) {
      bookingTrends.push({
        bucket: trendDate,
        bookings: bookingTrendByDate.get(trendDate) ?? 0,
      });
      trendDate = dailyBookingTrend
        ? shiftDashboardDate(trendDate, 1)
        : shiftDashboardDate(
            `${trendDate.slice(0, 7)}-28`,
            4
          ).slice(0, 7) + '-01';
    }

    const countByStatus = (rows, key) =>
      new Map(rows.map((row) => [row[key], Number(row.bookings)]));
    const paymentPerformanceMap = countByStatus(
      paymentPerformanceResult.rows,
      'payment_status'
    );
    const paymentPerformance = [
      ['fully_paid', 'Fully paid'],
      ['partially_paid', 'Partially paid'],
      ['unpaid', 'Unpaid'],
    ].map(([status, label]) => ({
      status,
      label,
      bookings: paymentPerformanceMap.get(status) ?? 0,
    }));

    const bookingStatusMap = countByStatus(bookingStatusResult.rows, 'status');
    const bookingStatuses = [
      ['pending', 'Pending'],
      ['confirmed', 'Confirmed'],
      ['completed', 'Completed'],
      ['cancelled', 'Cancelled'],
      ['no_show', 'No-show'],
    ].map(([status, label]) => ({
      status,
      label,
      bookings: bookingStatusMap.get(status) ?? 0,
    }));

    return res.json({
      status: 'success',
      period: {
        key: period,
        start_date: startDate,
        end_date: endDate,
        previous_start_date: previousStartDate,
        previous_end_date: previousEndDate,
        year,
      },
      summary,
      monthly_revenue: monthlyRevenue,
      booking_trends: bookingTrends,
      payment_performance: paymentPerformance,
      service_performance: servicePerformanceResult.rows.map((row) => ({
        service_id: row.service_id,
        service_name: row.service_name,
        vehicle_type: row.vehicle_type,
        bookings: Number(row.bookings),
        revenue: Number(row.revenue),
      })),
      booking_statuses: bookingStatuses,
      recent_bookings: recentBookingsResult.rows.map((row) => ({
        ...row,
        amount: Number(row.amount),
      })),
      recent_payments: recentPaymentsResult.rows.map((row) => ({
        ...row,
        amount: Number(row.amount),
      })),
      upcoming_bookings: upcomingBookingsResult.rows.map((row) => ({
        ...row,
        amount: Number(row.amount),
      })),
    });
  } catch (error) {
    console.error('Error fetching dashboard analytics:', error.message);

    return res.status(500).json({
      status: 'error',
      message: 'Unable to retrieve dashboard analytics.',
    });
  }
});

// Home route
app.get('/', (req, res) => {
  res.json({
    message: 'Express Car Wash API is running!',
  });
});

// Health check route
app.get('/api/health', (req, res) => {
  res.json({
    status: 'success',
    message: 'Backend is working correctly.',
  });
});

// Get active services
app.get('/api/services', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT service_id, vehicle_type, service_name, price
       FROM services
       WHERE is_active = TRUE
       ORDER BY service_id ASC`
    );

    return res.json({
      status: 'success',
      count: result.rows.length,
      services: result.rows,
    });
  } catch (error) {
    console.error('Error fetching services:', error.message);

    return res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve services.',
    });
  }
});

// Create a booking
app.post('/api/bookings', async (req, res) => {
  const {
    fullName,
    phone,
    date,
    time,
    vehicle,
    service,
    notes,
  } = req.body;

  // 1. Validate required fields
  if (
    typeof fullName !== 'string' ||
    !fullName.trim() ||
    typeof phone !== 'string' ||
    !phone.trim() ||
    typeof date !== 'string' ||
    typeof time !== 'string' ||
    typeof vehicle !== 'string' ||
    !vehicle.trim() ||
    typeof service !== 'string' ||
    !service.trim()
  ) {
    return res.status(400).json({
      status: 'error',
      message: 'Please provide all required booking details.',
    });
  }

  // 2. Validate the date format
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return res.status(400).json({
      status: 'error',
      message: 'Please provide a valid booking date.',
    });
  }

  // Check that the date actually exists
  const [year, month, day] = date.split('-').map(Number);
  const selectedDate = new Date(Date.UTC(year, month - 1, day));

  if (
    selectedDate.getUTCFullYear() !== year ||
    selectedDate.getUTCMonth() !== month - 1 ||
    selectedDate.getUTCDate() !== day
  ) {
    return res.status(400).json({
      status: 'error',
      message: 'The selected booking date is invalid.',
    });
  }

  // 3. Validate the time format
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    return res.status(400).json({
      status: 'error',
      message: 'Please provide a valid booking time.',
    });
  }

  // 4. Reject Saturdays
  // JavaScript: Sunday = 0, Saturday = 6
  if (selectedDate.getUTCDay() === 6) {
    return res.status(400).json({
      status: 'error',
      message: 'We are closed on Saturdays. Please select another day.',
    });
  }

  // 5. Check business hours
  if (time < OPEN_TIME || time > CLOSE_TIME) {
    return res.status(400).json({
      status: 'error',
      message: 'Bookings must be between 8:30 AM and 7:30 PM.',
    });
  }

  // 6. Reject past dates and times using Kenya's local time
  const now = getKenyaDateTime();

  if (date < now.date) {
    return res.status(400).json({
      status: 'error',
      message: 'You cannot book a date that has already passed.',
    });
  }

  if (date === now.date && time <= now.time) {
    return res.status(400).json({
      status: 'error',
      message: 'Please select a future booking time.',
    });
  }

  // 7. Validate Kenyan mobile number
  const normalizedPhone = phone.trim().replace(/[\s-]/g, '');

  const kenyanPhonePattern = /^(?:\+254|254|0)(?:7\d{8}|1\d{8})$/;

  if (!kenyanPhonePattern.test(normalizedPhone)) {
    return res.status(400).json({
      status: 'error',
      message: 'Please enter a valid Kenyan mobile number.',
    });
  }

  // 8. Validate optional notes
  if (
    notes !== undefined &&
    notes !== null &&
    typeof notes !== 'string'
  ) {
    return res.status(400).json({
      status: 'error',
      message: 'Booking notes must be text.',
    });
  }

  let client;

  try {
    client = await pool.connect();

    await client.query('BEGIN');

    // 9. Find the selected active service and its database price
    const serviceResult = await client.query(
      `SELECT service_id, price
       FROM services
       WHERE vehicle_type = $1
         AND service_name = $2
         AND is_active = TRUE`,
      [vehicle.trim(), service.trim()]
    );

    if (serviceResult.rows.length === 0) {
      await client.query('ROLLBACK');

      return res.status(400).json({
        status: 'error',
        message: 'The selected service is unavailable for this vehicle.',
      });
    }

    const selectedService = serviceResult.rows[0];
    const amount = selectedService.price;

    // 10. Prevent simultaneous requests from creating duplicate
    // customer records for the same normalized phone number.
    // This lock applies only to requests using the same phone number.
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      [normalizedPhone]
    );

    // Find existing customer
    let customerResult = await client.query(
      `SELECT customer_id
       FROM customers
       WHERE phone = $1
       LIMIT 1`,
      [normalizedPhone]
    );

    let customerId;

    if (customerResult.rows.length > 0) {
      customerId = customerResult.rows[0].customer_id;

      await client.query(
        `UPDATE customers
         SET full_name = $1
         WHERE customer_id = $2`,
        [fullName.trim(), customerId]
      );
    } else {
      customerResult = await client.query(
        `INSERT INTO customers (full_name, phone)
         VALUES ($1, $2)
         RETURNING customer_id`,
        [fullName.trim(), normalizedPhone]
      );

      customerId = customerResult.rows[0].customer_id;
    }

    // 11. Save the booking.
    // Different customers can book the same date and time.
    const bookingResult = await client.query(
      `INSERT INTO bookings (
         customer_id,
         service_id,
         booking_date,
         booking_time,
         amount,
         notes
       )
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING
         booking_id,
         status,
         amount,
         booking_date,
         booking_time`,
      [
        customerId,
        selectedService.service_id,
        date,
        time,
        amount,
        notes?.trim() || null,
      ]
    );

    await client.query('COMMIT');

    // 12. Return confirmation
    return res.status(201).json({
      status: 'success',
      message: 'Your booking has been submitted successfully!',
      booking: bookingResult.rows[0],
    });
  } catch (error) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error(
          'Transaction rollback failed:',
          rollbackError.message
        );
      }
    }

    console.error('Error creating booking:', error.message);

    return res.status(500).json({
      status: 'error',
      message: 'Unable to save your booking. Please try again.',
    });
  } finally {
    if (client) {
      client.release();
    }
  }
});

// Start server
app.listen(PORT, () => {
  console.log(
    `Express Car Wash API running at http://localhost:${PORT}`
  );
});

