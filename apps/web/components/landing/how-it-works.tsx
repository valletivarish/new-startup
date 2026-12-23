import { Briefcase, CircleCheck, ListChecks, Mic, User } from 'lucide-react';

/** How it works: four steps on one line, each with a small slice of what you see in the app. */
export function HowItWorks() {
  return (
    <section className="sec dk" id="how-it-works" aria-labelledby="how-h" data-sec data-ground="ink">
      <div className="wrap">
        <h2 id="how-h" className="h2 center" data-words>
          Get the calls off your team’s list
        </h2>
        <p className="lede center" style={{ maxWidth: '46rem' }}>
          You say what you need to know and from whom. HRVoice does the ringing, the waiting and the writing down.
        </p>
        <ol className="steps">
          <li className="step" data-pop>
            <span className="n">1</span>
            <h3>Pick the call you repeat most</h3>
            <p>Screening applicants, appointment reminders, order checks, new enquiries or feedback. Each one is ready; add your own questions.</p>
            <div className="mini">
              <div className="r">
                <Briefcase aria-hidden strokeWidth={1.5} />
                <b style={{ fontWeight: 600 }}>Software engineer, Pune</b>
              </div>
              <div className="r good">
                <CircleCheck aria-hidden strokeWidth={2} />
                Job description added
              </div>
              <div className="r">
                <ListChecks aria-hidden strokeWidth={1.5} />6 must-ask questions
              </div>
            </div>
          </li>
          <li className="step" data-pop>
            <span className="n">2</span>
            <h3>Say who needs a call</h3>
            <p>Type them in, upload the list you already have, or let applicants come in from your website.</p>
            <div className="mini">
              {[
                ['Kavya Menon', 'From resume'],
                ['Rohan Das', 'From spreadsheet'],
                ['Arjun Nair', 'Applied on website'],
              ].map(([name, from]) => (
                <div className="r" key={name}>
                  <User aria-hidden strokeWidth={1.5} />
                  {name}
                  <span className="tag">{from}</span>
                </div>
              ))}
            </div>
          </li>
          <li className="step" data-pop>
            <span className="n">3</span>
            <h3>Hear it before they do</h3>
            <p>Take the call yourself in your browser, as a customer or applicant would, and change anything you don’t like.</p>
            <div className="mini mic">
              <Mic aria-hidden strokeWidth={1.5} />
              <span className="lv" aria-hidden>
                {[30, 55, 40, 75, 100, 65, 85, 50, 35, 25].map((h, i) => (
                  <i key={i} className={i > 7 ? 'off' : undefined} style={{ height: `${h}%` }} />
                ))}
              </span>
              <div className="r good">
                <CircleCheck aria-hidden strokeWidth={2} />
                Your microphone is on
              </div>
            </div>
          </li>
          <li className="step" data-pop>
            <span className="n">4</span>
            <h3>Get on with your real work</h3>
            <p>Once calling is switched on for your account, HRVoice phones each person, says your company name first and brings back the answers.</p>
            <div className="mini">
              <div className="r">
                <User aria-hidden strokeWidth={1.5} />
                Kavya Menon<span className="tag">Waiting</span>
              </div>
              <div className="r">
                <User aria-hidden strokeWidth={1.5} />
                Varun Singh<span className="tag on">On the call</span>
              </div>
              <div className="r">
                <User aria-hidden strokeWidth={1.5} />
                Arjun Nair<span className="tag">Ringing</span>
              </div>
            </div>
          </li>
        </ol>
      </div>
    </section>
  );
}
