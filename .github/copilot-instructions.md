# EXPRESS CAR WASH — PROJECT INSTRUCTIONS

## 1. Project Overview

This is a full-stack website for Express Car Wash, a car wash business based in Homabay, Kenya.

The website allows customers to:
- Explore available car wash services.
- View business information.
- Contact the business.
- Make bookings.
- Understand booking and payment information.

It also provides an administrator dashboard for managing bookings and payments.

The brand identity is:

- Business name: Express Car Wash
- Slogan: Fast. Clean. Reliable.
- Location: Kanyadhiang', Daraja, near the bridge, Homabay.
- Operating hours: Sunday–Friday, 8:30 AM–7:30 PM.
- Currency: Kenyan Shillings (KSh).

Motorcycles are eligible for Full Wash only. Preserve this business rule.

## 2. Existing Technology Stack

Frontend:
- React
- Vite
- Tailwind CSS

Backend:
- Node.js
- Express.js

Database:
- PostgreSQL
- pgAdmin for database administration

Existing development URLs:
- Frontend: http://localhost:5173
- Backend: http://localhost:5000

Database:
- express_car_wash

Do not introduce another framework or replace the existing technology stack without first explaining the benefits, disadvantages and migration implications.

## 3. Existing Functionality

The website already includes:

### Public Website
- Home page.
- Services page.
- About page.
- Contact page.
- Booking functionality.

### Backend
- Express API.
- PostgreSQL database connection.
- Booking-related endpoints.
- Customer and service data management.
- Administrator authentication.
- Administrative booking and payment endpoints.

### Administrator Dashboard
- Dashboard statistics.
- Booking management.
- Booking search and filtering.
- Booking status management.
- Payment recording.

Do not rebuild existing functionality simply because a different implementation is possible.

Inspect the existing implementation before making changes.

## 4. Critical Areas That Must Not Be Changed Without Permission

The following areas are sensitive and must be protected.

### Database
Do not:
- Drop existing tables.
- Delete existing records.
- Rename database tables or columns.
- Change primary keys or foreign keys.
- Remove constraints, indexes or triggers.
- Modify database relationships unnecessarily.
- Run destructive SQL commands.

Any proposed schema change must first be explained and approved.

Use migrations for necessary database changes. Never assume that resetting the database is acceptable.

### Authentication and Security
Do not:
- Remove administrator authentication.
- Bypass requireAdmin middleware.
- Expose administrator credentials.
- Store passwords in plain text.
- Expose session secrets or environment variables.
- Weaken existing authentication or authorization checks.

### Booking System
Do not:
- Break the existing customer booking process.
- Change booking validation without understanding its purpose.
- Remove existing booking statuses.
- Allow invalid vehicle and service combinations.
- Change booking prices without authorization.

### Payment System
Payments are especially sensitive.

The payments table contains:
- payment_id
- booking_id
- amount
- payment_method
- transaction_reference
- status
- paid_at
- created_at

The payments_status_check constraint currently permits:
- pending
- successful
- failed
- refunded

Important payment rules:

1. Only successful payments with a valid paid_at timestamp count towards the amount paid.
2. A booking may receive partial payments.
3. A booking must never receive payments exceeding its outstanding balance.
4. A fully paid booking must not accept additional payments.
5. Payment recording must remain protected against concurrent requests.
6. Payment records must not be deleted or modified casually.
7. Never mark a payment successful without a valid payment operation.

The existing payment endpoint uses a database transaction and locks the booking row. Preserve this protection.

The admin bookings endpoint is being updated to return:
- total_paid
- remaining_balance
- payment_status

The frontend should use these values to determine whether another payment can be recorded.

Do not weaken the backend payment validation to solve a frontend problem.

## 5. Development and Coding Rules

Before changing anything:

1. Inspect the relevant files.
2. Understand how the existing components and endpoints interact.
3. Identify possible effects on other functionality.
4. Make the smallest appropriate change.
5. Test the result.

Do not:
- Rewrite entire files unnecessarily.
- Duplicate existing components or API endpoints.
- Introduce unnecessary dependencies.
- Create multiple implementations of the same functionality.
- Replace working code merely to follow personal coding preferences.

Follow the existing folder structure and naming conventions.

Use reusable React components where appropriate.

Keep frontend API calls organized through the existing service layer.

Use environment variables for configuration and secrets.

Validate input on both the frontend and backend.

Handle loading states, empty states, errors and successful operations properly.

## 6. Responsive Design Requirements

The website must work properly on:

- Desktop computers.
- Laptops.
- Tablets.
- Mobile phones.

Responsive design is not optional.

Pay particular attention to:
- Navigation.
- Mobile hamburger menu.
- Booking forms.
- Service cards.
- Tables.
- Admin dashboard layouts.
- Modals and dialogs.
- Buttons and form controls.

The mobile navigation must actually function, not merely look attractive.

Avoid horizontal overflow and content being cut off on small screens.

## 7. Design Direction

The website should look like a professional commercial car wash website.

Prioritize:
- Clean layouts.
- Strong visual hierarchy.
- Consistent spacing.
- Professional typography.
- High-quality imagery.
- Clear calls to action.
- Consistent branding.
- Accessible colour contrast.
- Subtle animations where appropriate.

Do not sacrifice usability for visual effects.

Keep the public website visually consistent with the administrator dashboard while allowing the dashboard to prioritize information density and operational efficiency.

## 8. Production Quality Requirements

Consider the following throughout development:

- Authentication and authorization.
- Input validation.
- Secure session management.
- Database integrity.
- Error handling.
- Protection against SQL injection.
- Rate limiting where appropriate.
- Secure handling of customer information.
- Accessibility.
- Responsive layouts.
- Performance.
- Maintainability.
- Logging and debugging.
- Data consistency.
- Concurrency protection.

Do not claim a feature is production-ready unless its important security and failure cases have been considered.

## 9. How to Work With Me

Work incrementally.

Before making significant changes:
- Explain what needs improvement.
- Explain which files will be affected.
- Identify any risks.
- Avoid modifying unrelated functionality.

After implementing a feature:
- Explain what changed.
- Identify the files modified.
- Explain how to test it.
- Report any remaining issues.

Do not ask me to repeatedly provide files that are already available in the workspace.

Do not assume a task is complete merely because the code compiles.

Test actual user workflows whenever possible.

After every major completed milestone, suggest an appropriate Git commit message.

Be direct and accurate. If something is broken, explain the actual cause instead of hiding it behind unnecessary changes.

## 10. General Rule

Preserve existing working functionality.

Improve the website systematically, with particular attention to reliability, security, usability, responsiveness and maintainability.

Do not make destructive changes or major architectural decisions without my approval.