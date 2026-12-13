import { Briefcase, CircleCheck, ListChecks, Mic, User } from 'lucide-react';

/** How it works: four steps on one line, each with a small slice of what you see in the app. */
export function HowItWorks() {
  return (
    <section className="sec dk" id="how-it-works" aria-labelledby="how-h" data-sec data-ground="ink">
      <div className="wrap">
        <h2 id="how-h" className="h2 center" data-words>
          Set up today. Call when you’re ready
        </h2>
        <p className="lede center" style={{ maxWidth: '46rem' }}>
          Add a job and the people for it, then hear a test call in your browser. Calls to candidates’ phones start once
          your calling number is set up.
        </p>
        <ol className="steps">
          <li className="step" data-pop>
            <span className="n">1</span>
            <h3>Add the job</h3>
            <p>Paste the job description or upload the file, then add the questions every candidate must answer.</p>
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
            <h3>Add people</h3>
            <p>Add them one by one, upload a spreadsheet or resumes, or let them apply on your website.</p>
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
            <h3>Hear a test call</h3>
            <p>Take the call yourself in your browser, answering as a candidate would. No calling number needed.</p>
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
            <h3>Calls go out</h3>
            <p>We set up your calling number with you. Then HRVoice phones each candidate and asks your questions.</p>
            <div className="mini">
              <div className="r">
                <User aria-hidden strokeWidth={1.5} />
                Kavya Menon<span className="tag">Waiting</span>
              </div>
              <div className="r">
                <User aria-hidden strokeWidth={1.5} />
                Priya Raghunathan<span className="tag on">On the call</span>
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
