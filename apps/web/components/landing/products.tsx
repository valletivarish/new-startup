import Link from 'next/link';
import { SIGNUP_HREF } from '../site/kit';
import { PRODUCTS } from '../../lib/products';


/** Every product, in one list: HRVoice is the one you can use today; the rest are named and marked as not ready. */
export function Products() {
  return (
    <section className="sec dk" id="products" aria-labelledby="products-h" data-sec data-ground="ink">
      <div className="wrap">
        <h2 id="products-h" className="h2" data-words>
          HRVoice is ready. Three more are on the way
        </h2>
        <p className="lede" style={{ maxWidth: '46rem' }}>
          Start with HRVoice today. The other three will take support, sales and front desk calls off your team’s
          hands.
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
    </section>
  );
}
