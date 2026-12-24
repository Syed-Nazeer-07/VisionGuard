import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { ArrowDown, ArrowRight, ArrowUpRight, ChevronRight, Film, Menu, Monitor, ScanLine, ShieldCheck, Video, X } from 'lucide-react';
import { ThemeControl } from '../components/theme/ThemeControl';
import '@fontsource/barlow-semi-condensed/latin-600.css';
import '@fontsource/barlow-semi-condensed/latin-700.css';
import './Landing.css';

const sections = [
  { id: 'platform', label: 'Product' },
  { id: 'capabilities', label: 'Capabilities' },
  { id: 'workflow', label: 'Workflow' },
];

function Brand() {
  return <a href="/" className="vgn-brand" aria-label="VisionGuard homepage">
    <img src="/brand-mark.svg?v=20261111" alt="" width="34" height="34"/>
    <span>VisionGuard</span>
  </a>;
}

// YOLO11s full frame plus adaptive detail, in 1280 × 720 source coordinates.
// Static results keep the public page independent of the inference runtime.
const sampleBoxes = [
  [221,627,130,85], [172,594,120,72], [567,499,50,35], [646,566,71,53], [806,508,48,43],
  [654,407,47,48], [456,542,72,52], [543,662,114,57], [631,472,34,26]
];

type Kind = 'car' | 'truck' | 'bus' | 'motorcycle';
const kinds: [Kind | 'all', string][] = [['all','Everything'], ['car','Cars'], ['truck','Trucks'], ['bus','Buses'], ['motorcycle','Motorcycles']];

// An illustration, not detector output: [kind, starting position in %] for each lane.
const lanes: { seconds: number; reverse?: boolean; vehicles: [Kind, number][] }[] = [
  { seconds: 17, reverse: true, vehicles: [['car',8], ['truck',41], ['car',76]] },
  { seconds: 23, reverse: true, vehicles: [['bus',22], ['motorcycle',58], ['car',88]] },
  { seconds: 20, vehicles: [['truck',12], ['car',49], ['motorcycle',80]] },
  { seconds: 14, vehicles: [['car',4], ['car',37], ['bus',66]] }
];

// Top view, facing right.
function Vehicle({ kind }: { kind: Kind }) {
  if (kind === 'truck') return <svg viewBox="0 0 190 60"><rect x="2" y="4" width="134" height="52" rx="5"/><rect x="142" y="8" width="46" height="44" rx="12"/><path d="M166 13h9q6 17 0 34h-9z"/></svg>;
  if (kind === 'bus') return <svg viewBox="0 0 170 60"><rect x="2" y="5" width="166" height="50" rx="14"/><path d="M148 11h9q8 19 0 38h-9zM22 14h22v32H22zM54 14h22v32H54zM86 14h22v32H86z"/></svg>;
  if (kind === 'motorcycle') return <svg viewBox="0 0 54 34"><rect x="2" y="13" width="50" height="8" rx="4"/><ellipse cx="26" cy="17" rx="13" ry="9"/><path d="M35 3h4v28h-4z"/></svg>;
  return <svg viewBox="0 0 100 52"><rect x="2" y="3" width="96" height="46" rx="18"/><path d="M62 9h10q9 17 0 34H62zM22 11h9v30h-9q-7-15 0-30z"/></svg>;
}

const rise = (i: number) => ({ 'data-rise': true, style: { '--i': i } as CSSProperties });

export function Landing() {
  const [overlay, setOverlay] = useState(true);
  const [filter, setFilter] = useState<Kind | 'all'>('all');
  const [review, setReview] = useState<'Open' | 'Reviewed' | 'Dismissed'>('Open');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [active, setActive] = useState('');
  const [scrolled, setScrolled] = useState(false);
  const menuRef = useRef<HTMLButtonElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const marker = (headerRef.current?.getBoundingClientRect().height ?? 68) + 64;
      const reached = sections.filter(item => (document.getElementById(item.id)?.getBoundingClientRect().top ?? Infinity) <= marker);
      setActive(reached.at(-1)?.id ?? '');
      setScrolled(window.scrollY > 12);
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(update); };
    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      window.cancelAnimationFrame(frame);
    };
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMobileOpen(false);
      menuRef.current?.focus();
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [mobileOpen]);

  useEffect(() => {
    if (!('IntersectionObserver' in window) || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    // Content is only hidden for reveal once we know it can be shown again.
    rootRef.current?.classList.add('vgn-motion');
    const observer = new IntersectionObserver(entries => entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add('vgn-revealed');
      observer.unobserve(entry.target);
    }), { rootMargin: '0px 0px -12% 0px' });
    document.querySelectorAll('.vgn-reveal').forEach(section => observer.observe(section));
    return () => observer.disconnect();
  }, []);

  const sectionLinks = sections.map(({ id, label }) => <a key={id} href={'#' + id}
    aria-current={active === id ? 'location' : undefined} onClick={() => setMobileOpen(false)}>{label}</a>);

  return <div ref={rootRef} className="vgn">
    <a href="#main" className="vgn-skip">Skip to content</a>
    <header ref={headerRef} className="vgn-header" data-scrolled={scrolled}>
      <nav className="vgn-shell vgn-nav" aria-label="Primary navigation">
        <Brand/>
        <div className="vgn-nav-links">{sectionLinks}</div>
        <div className="vgn-nav-tools">
          <ThemeControl expanded/>
          <div className="vgn-nav-actions">
            <a className="vgn-sign-in" href="/login">Sign in</a>
            <a className="vgn-button vgn-button-accent" href="/register">Get started <ArrowUpRight size={16}/></a>
          </div>
          <button type="button" ref={menuRef} className="vgn-menu-button" aria-expanded={mobileOpen}
            aria-controls="vgn-mobile-navigation" aria-label={mobileOpen ? 'Close navigation' : 'Open navigation'}
            onClick={() => setMobileOpen(value => !value)}>{mobileOpen ? <X size={21}/> : <Menu size={21}/>}</button>
        </div>
      </nav>
      {mobileOpen && <nav className="vgn-mobile-navigation" id="vgn-mobile-navigation" aria-label="Mobile navigation">
        {sectionLinks}
        <a href="/login">Sign in <ChevronRight size={16}/></a>
        <a href="/register">Get started <ArrowUpRight size={16}/></a>
      </nav>}
      <span className="vgn-progress" aria-hidden="true"/>
    </header>

    <main id="main">
      <section className="vgn-hero">
        <div className="vgn-shell vgn-hero-content">
          <h1><span><span>Every vehicle,</span></span> <span><span className="vgn-locked">tracked.</span></span></h1>
          <div className="vgn-hero-row">
            <p>VisionGuard follows cars, trucks, buses and motorcycles across live cameras or recorded video, right in your browser.</p>
            <div className="vgn-hero-actions">
              <a href="/register" className="vgn-button vgn-button-accent">Get started <ArrowUpRight size={18}/></a>
              <a href="#platform" className="vgn-button vgn-button-line">See a real frame <ArrowDown size={17}/></a>
            </div>
          </div>
        </div>
        <figure className="vgn-hero-demo">
          <div className="vgn-road" data-filter={filter} role="img" aria-label="Illustration of vehicles on a four-lane road, each outlined and labelled by type">
            {lanes.map((lane, row) => <div className="vgn-road-lane" data-reverse={lane.reverse || undefined} key={row}>
              {lane.vehicles.map(([kind, at]) => <div className="vgn-run" key={at}
                style={{ '--at': at + '%', animationDuration: lane.seconds + 's', animationDelay: -(lane.seconds * at / 100) + 's' } as CSSProperties}>
                <span className="vgn-vehicle" data-kind={kind}><Vehicle kind={kind}/><i/><b>{kind}</b></span>
              </div>)}
            </div>)}
          </div>
          <figcaption className="vgn-shell">
            <div role="group" aria-label="Highlight a vehicle type">
              {kinds.map(([id, label]) => <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}
            </div>
            <span>Illustration. Pick a type to isolate it.</span>
          </figcaption>
        </figure>
      </section>

      <section className="vgn-section vgn-shell vgn-reveal" id="platform">
        <div className="vgn-product-showcase">
          <div className="vgn-product-heading">
            <h2>This is a real motorway.</h2>
            <figure className="vgn-example">
              <div>
                <img src="/imagery/motorway-recording-frame.webp" width="960" height="540" loading="lazy"
                  alt="Cars and trucks approaching a bridge on the A40 motorway"/>
                {overlay && <svg viewBox="0 0 1280 720" aria-hidden="true">
                  {sampleBoxes.map(([x,y,w,h]) => <rect key={x} x={x} y={y} width={w} height={h} pathLength={1}/>)}
                </svg>}
              </div>
              <figcaption><button type="button" aria-pressed={overlay} onClick={() => setOverlay(v => !v)}>
                <ScanLine size={16}/> {overlay ? 'Hide detections' : 'Show detections'}</button>
                <a href="https://commons.wikimedia.org/wiki/File:Motorway_A40_-_on_bridge_above_the_traffic.webm">Kathinka Engels · CC BY 4.0</a>
              </figcaption>
            </figure>
          </div>
          <div className="vgn-feature-strip" aria-label="Analysis capabilities">
            <div {...rise(0)}><h3>Vehicle detection</h3><p>Boxes and classes for what is on the road.</p></div>
            <div {...rise(1)}><h3>Movement tracking</h3><p>Each vehicle keeps its track across frames.</p></div>
            <div {...rise(2)}><h3>Structured findings</h3><p>Session summaries you can return to and export.</p></div>
          </div>
          <a href="/register" className="vgn-text-action">Open the workspace <ArrowRight size={16}/></a>
        </div>
      </section>

      <section className="vgn-sources vgn-section vgn-reveal" id="capabilities">
        <div className="vgn-shell"><h2>Point it at anything that moves.</h2></div>
        <div className="vgn-source-grid">
          <article {...rise(0)}><div className="vgn-shell"><h3>Recorded video</h3><p>Open a local recording and inspect traffic at your own pace.</p><Film aria-hidden="true"/></div></article>
          <article {...rise(1)}><div className="vgn-shell"><h3>Live camera</h3><p>Connect a supported camera with your browser's permission.</p><Video aria-hidden="true"/></div></article>
          <article {...rise(2)}><div className="vgn-shell"><h3>Browser tab</h3><p>Share a browser tab to analyze the video playing there.</p><Monitor aria-hidden="true"/></div></article>
        </div>
      </section>

      <section className="vgn-section vgn-shell vgn-reveal" id="workflow">
        <h2>Three stops from footage to report.</h2>
        <ol className="vgn-workflow">
          <li {...rise(0)}><h3>Choose a source</h3><p>Upload a recording or try the included motorway sample.</p></li>
          <li {...rise(1)}><h3>Inspect the scene</h3><p>Seek through the recording or slow playback to give the detector more time per second of footage.</p></li>
          <li {...rise(2)}><h3>Share your findings</h3><p>Review flagged observations and download a summary PDF or detailed records.</p></li>
        </ol>
      </section>

      <section className="vgn-records vgn-section vgn-reveal" id="records">
        <div className="vgn-shell vgn-records-layout">
          <div>
            <h2>A flag is a question. You answer it.</h2>
            <p>Revisit session history, inspect flagged observations, then review, dismiss or reopen them. Download summaries as PDF or CSV and review records as CSV.</p>
          </div>
          <div className="vgn-ticket" data-state={review}>
            <div className="vgn-ticket-head"><ShieldCheck size={20} aria-hidden="true"/> Example review candidate</div>
            <strong>Vehicle flagged for a closer look</strong>
            <p>Flags are prompts for human judgment, not proof of an offence.</p>
            <output aria-live="polite">{review}</output>
            <div className="vgn-ticket-actions">
              {review === 'Open'
                ? <><button type="button" onClick={() => setReview('Reviewed')}>Mark reviewed</button><button type="button" onClick={() => setReview('Dismissed')}>Dismiss</button></>
                : <button type="button" onClick={() => setReview('Open')}>Reopen</button>}
            </div>
          </div>
        </div>
      </section>

      <section className="vgn-section vgn-shell vgn-reveal" id="technology">
        <h2>Your footage stays put.</h2>
        <div className="vgn-sides">
          <div {...rise(0)}><h3>Stays in your browser</h3><dl>
            <div><dt>Detection</dt><dd>YOLO11s and vehicle tracking run on your device.</dd></div>
            <div><dt>Original recordings</dt><dd>Not uploaded for detection. Saving a copy on this device is optional.</dd></div>
          </dl></div>
          <div {...rise(1)}><h3>Leaves only if you choose</h3><dl>
            <div><dt>Video backup</dt><dd>Cloud video backup requires explicit upload.</dd></div>
            <div><dt>Session details</dt><dd>Cloud synchronization of analysis metadata is optional.</dd></div>
          </dl></div>
        </div>
      </section>

      <section className="vgn-faq vgn-section vgn-reveal" id="answers">
        <div className="vgn-shell vgn-faq-layout">
          <div><h2>Frequently asked questions.</h2></div>
          <div className="vgn-faq-items">
            <details><summary>Do I need to install anything?<ChevronRight size={19}/></summary><p>VisionGuard runs in a supported browser. A modern Chromium-based browser such as Chrome or Edge is recommended.</p></details>
            <details><summary>Can I use my own footage?<ChevronRight size={19}/></summary><p>Yes. Open a local video, use a supported camera or share an authorized browser tab. Included sample footage is also available.</p></details>
            <details><summary>Does VisionGuard upload my video?<ChevronRight size={19}/></summary><p>Detection happens in your browser. Original-video retention on your device is optional, and cloud backup requires an explicit upload.</p></details>
            <details><summary>Are the speed estimates exact?<ChevronRight size={19}/></summary><p>No. They are uncalibrated optical estimates, not verified road speeds. Review flags require human judgment and are not proof of an offence.</p></details>
          </div>
        </div>
      </section>

      <section className="vgn-cta">
                <div className="vgn-shell">
          <div><h2>Put it on the road.</h2><p className="vgn-cta-copy">Try the included footage or bring a recording of your own.</p></div>
          <div className="vgn-cta-actions">
            <a href="/register" className="vgn-button vgn-button-accent">Get started <ArrowUpRight size={17}/></a>
            <a href="/login" className="vgn-text-action">Sign in <ArrowRight size={16}/></a>
          </div>
        </div>
      </section>
    </main>
    <footer className="vgn-footer vgn-shell">
      <Brand/>
      <a href="https://commons.wikimedia.org/wiki/File:Motorway_A40_-_on_bridge_above_the_traffic.webm">Motorway footage by Kathinka Engels · CC BY 4.0</a>
    </footer>
  </div>;
}
