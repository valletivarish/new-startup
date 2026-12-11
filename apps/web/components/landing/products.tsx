import Link from 'next/link';
import { SIGNUP_HREF } from '../site/kit';

const PRODUCTS = [
  { name: 'HRVoice', does: 'Screening calls to job applicants', ready: true },
  { name: 'CustomerVoice', does: 'Customer support calls', ready: false },
  { name: 'SalesVoice', does: 'Sales and lead qualification calls', ready: false },
  { name: 'ReceptionVoice', does: 'Front desk and reception calls', ready: false },
] as const;

/** Every product, in one list: HRVoice is the one you can use today; the rest are named and marked as not ready. */
export function Products() {
  return (
    <section className="sec dk" id="products" aria-labelledby="products-h" data-sec data-ground="ink">
      <div className="wrap">
        <h2 id="products-h" className="h2" data-words>
          HRVoice is ready. Three more are on the way
        </h2>
        <p className="lede" style={{ maxWidth: '46rem' }}>
          Each one takes the first phone call a team has to make. HRVoice screens job applicants today. Calls for
          support, sales and reception aren’t open yet.
        </p>
        <ul className="prods">
          {PRODUCTS.map((p) => (
            <li key={p.name} className={p.ready ? undefined : 'soon'} data-pop>
              <b>{p.name}</b>
              <span className="does">{p.does}</span>
              {p.ready ? (
                <span className="end">
                  <span className="chip meets">Ready</span>
                  <Link className="btn p" href={SIGNUP_HREF}>
                    Create account
                  </Link>
                </span>
              ) : (
                <span className="end">
                  <span className="chip">Coming soon</span>
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>
      <div className="ghost" aria-hidden>
        Voice
      </div>
    </section>
  );
}
