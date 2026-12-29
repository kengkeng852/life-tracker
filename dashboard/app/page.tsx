import type { ReactNode } from 'react';
import { moneyPeriod, periodOptions } from '../../src/features/money/money-period.ts';
import { dashboardClient, moneyRemote, verifyOwner } from '../lib/dashboard-server';
import { aggregateInput, assistantConfig, assistantPreview } from '../lib/money-assistant';
import { InvalidMoneyPayload, readMoney } from '../lib/money-sync';
import { baht, filterHref, moneyReport, reportCategories, reportFilters, reportToday, sharePercent, type Search } from '../lib/money-report';
import { signOut } from './actions';
import { DraftNavigationGuard } from './draft-navigation';
import { EntryForm } from './entry-form';
import { MoneyExplanation } from './money-explanation';
import { SignIn } from './sign-in';

export const dynamic = 'force-dynamic';

function Shell({ children, showSignOut = false, protectDraft = false }: {
  children: ReactNode; showSignOut?: boolean; protectDraft?: boolean;
}) {
  const shell = (
    <>
      <a href="#main" className="skip-link">Skip to content</a>
      <header className="top-bar">
        <div className="frame top-content">
          <a href="/" className="brand" data-report-navigation>Kengy</a>
          {showSignOut && <form action={signOut} data-draft-sign-out><button className="secondary">Sign out</button></form>}
        </div>
      </header>
      <main className="frame main" id="main">{children}</main>
    </>
  );
  return protectDraft ? <DraftNavigationGuard>{shell}</DraftNavigationGuard> : shell;
}

function AccessPanel({ title, children, showSignOut }: { title: string; children: ReactNode; showSignOut?: boolean }) {
  return (
    <Shell showSignOut={showSignOut}>
      <section className="panel access stack" aria-labelledby="access-title">
        <h1 id="access-title">{title}</h1>
        {children}
      </section>
    </Shell>
  );
}

async function loadDashboard() {
  try {
    const client = await dashboardClient(false);
    if (!client) return { access: 'setup' } as const;
    const access = await verifyOwner(client);
    if (access !== 'owner') return { access } as const;
    const snapshot = await readMoney(moneyRemote(client));
    return { access, entries: snapshot.entries, revision: snapshot.revision } as const;
  } catch (error) {
    return { access: error instanceof InvalidMoneyPayload ? 'invalid' : 'unavailable' } as const;
  }
}

export default async function Dashboard({ searchParams }: { searchParams: Promise<Search> }) {
  const result = await loadDashboard();
  if (result.access === 'setup') {
    return <AccessPanel title="Connect the dashboard"><p>Set the Supabase URL and publishable key for this server, then restart it.</p></AccessPanel>;
  }
  if (result.access === 'signed-out') {
    return <AccessPanel title="Sign in to Kengy"><p>Use the same owner account you use for mobile sync.</p><SignIn /></AccessPanel>;
  }
  if (result.access === 'denied') {
    return <AccessPanel title="Owner access required" showSignOut><p>Sign out and use the account provisioned for Kengy sync.</p></AccessPanel>;
  }
  if (result.access !== 'owner') {
    return (
      <AccessPanel title="Money is unavailable" showSignOut>
        <p role="alert">{result.access === 'invalid'
          ? 'The Money format could not be read. Check the cloud copy in the mobile app.'
          : 'The cloud connection could not be verified. Check your connection and try again.'}</p>
        <a href="/" className="secondary">Try again</a>
      </AccessPanel>
    );
  }

  const today = reportToday();
  const categories = reportCategories(result.entries);
  const filter = reportFilters(await searchParams, today, categories);
  const report = moneyReport(result.entries, filter);
  const config = assistantConfig();
  const explanationInput = config && report.visible.length > 0 ? aggregateInput(filter, report) : null;
  const confirmation = config && explanationInput ? assistantPreview(config.key, filter, result.revision, explanationInput) : null;
  const navigation = filter.period === 'Custom' ? null : moneyPeriod(filter.anchor, filter.period);
  const trendMax = report.weeks.reduce((max, [, { income, spent }]) =>
    income > max ? (income > spent ? income : spent) : (spent > max ? spent : max), 0n
  );
  return (
    <Shell showSignOut protectDraft>
      <header className="report-header">
        <div><h1>Money</h1><p>Income, spending and cash flow</p></div>
        <a className="secondary" href="#new-entry">Add entry</a>
      </header>

      <section className="panel filters stack" aria-label="Report filters">
        <div className="period-row">
          <nav aria-label="Report periods" className="periods">
            {periodOptions.map((period) => <a key={period} href={filterHref(period, filter.anchor, filter.category)} data-report-navigation
              className={period === filter.period ? 'selected' : undefined}
              aria-current={period === filter.period ? 'true' : undefined}>{period}</a>)}
          </nav>
          <div className="period-range">
            {navigation?.earlier && filter.period !== 'Custom' &&
              <a className="secondary" href={filterHref(filter.period, navigation.earlier, filter.category)} aria-label="Previous period" data-report-navigation>←</a>}
            <span className="numerals">{filter.start}{filter.start !== filter.end && ` to ${filter.end}`}</span>
            {navigation?.later && filter.period !== 'Custom' &&
              <a className="secondary" href={filterHref(filter.period, navigation.later, filter.category)} aria-label="Next period" data-report-navigation>→</a>}
          </div>
        </div>
        <form method="get" action="/" className="filter-fields" data-report-navigation>
          {filter.period !== 'Custom' && <>
            <input type="hidden" name="period" value={filter.period} />
            <input type="hidden" name="anchor" value={filter.anchor} />
          </>}
          <label>From<input name="start" type="date" defaultValue={filter.start} required /></label>
          <label>Through<input name="end" type="date" defaultValue={filter.end} required /></label>
          <label>Category<select name="category" defaultValue={filter.category}>
            <option value="">All categories</option>
            {categories.map((category) => <option key={category} value={category}>{category}</option>)}
          </select></label>
          <button className="secondary">Apply filters</button>
        </form>
        {filter.message && <p role="alert" className="notice">{filter.message}</p>}
      </section>

      <section aria-label="Money totals">
        <dl className="totals">
          <div className="panel net"><dt>Net</dt><dd>{baht(report.net)}</dd></div>
          <div className="panel"><dt>Income</dt><dd>{baht(report.income)}</dd></div>
          <div className="panel"><dt>Spending</dt><dd>{baht(report.spent)}</dd></div>
        </dl>
      </section>

      {confirmation && explanationInput &&
        <MoneyExplanation key={confirmation.id} preview={explanationInput} confirmation={confirmation} />}

      <div className="report-grid">
        <div className="detail-stack">
          <section className="panel stack" aria-labelledby="trend-heading">
            <div className="section-heading">
              <h2 id="trend-heading">Weekly cash flow</h2>
              {report.weeks.length > 0 && <p>Weeks with entries · Monday start</p>}
            </div>
            {report.weeks.length === 0 ? <p>No entries in this range.</p> : (
              <div className="table-wrap" role="region" aria-labelledby="trend-heading" tabIndex={0}>
                <table>
                  <thead><tr><th scope="col">Week of</th><th scope="col" className="amount">Income</th>
                    <th scope="col" className="amount">Spending</th><th scope="col" className="amount">Net</th></tr></thead>
                  <tbody>{report.weeks.map(([week, { income, spent }]) => (
                    <tr key={week}>
                      <th scope="row">{week}</th>
                      <td className="amount"><span>{baht(income)}</span><div className="bar-track" aria-hidden="true">
                        <div className="bar income" style={{ width: `${sharePercent(income, trendMax)}%` }} />
                      </div></td>
                      <td className="amount"><span>{baht(spent)}</span><div className="bar-track" aria-hidden="true">
                        <div className="bar spending" style={{ width: `${sharePercent(spent, trendMax)}%` }} />
                      </div></td>
                      <td className="amount">{baht(income - spent)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </section>

          <section className="panel stack" aria-labelledby="transactions-heading">
            <div className="section-heading"><h2 id="transactions-heading">Transactions</h2>
              <p>{report.visible.length} {report.visible.length === 1 ? 'entry' : 'entries'}</p>
            </div>
            {report.visible.length === 0 ? <p>No entries match these filters.</p> : (
              <div className="table-wrap" role="region" aria-labelledby="transactions-heading" tabIndex={0}>
                <table>
                  <thead><tr><th scope="col">Date</th><th scope="col">Transaction</th>
                    <th scope="col" className="amount">Amount</th></tr></thead>
                  <tbody>{report.visible.map(({ id, dateKey, category, name, kind, satang }) => (
                    <tr key={id}>
                      <td className="numerals">{dateKey}</td>
                      <td><span>{name ?? category}</span>{name && <small className="transaction-note">{category}</small>}</td>
                      <td className="amount"><span>{baht(kind === 'expense' ? -satang : satang)}</span>
                        <small className="transaction-note transaction-type">{kind}</small></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </section>
        </div>
        <aside className="detail-stack">
          <section className="panel stack" id="new-entry" aria-labelledby="entry-heading">
            <h2 id="entry-heading">Add transaction</h2>
            <EntryForm today={today} categories={categories} />
          </section>

          <section className="panel stack" aria-labelledby="category-heading">
            <h2 id="category-heading">Spending by category</h2>
            {report.spendingByCategory.length === 0 ? <p>No spending in this range.</p> : (
              <ul className="category-list">{report.spendingByCategory.map(([category, spent]) => (
                <li key={category}>
                  <div className="category-row"><span>{category}</span><strong className="amount">{baht(spent)}</strong></div>
                  <div className="bar-track" aria-hidden="true">
                    <div className="bar spending" style={{ width: `${sharePercent(spent, report.spent)}%` }} />
                  </div>
                </li>
              ))}</ul>
            )}
          </section>
        </aside>
      </div>
    </Shell>
  );
}
