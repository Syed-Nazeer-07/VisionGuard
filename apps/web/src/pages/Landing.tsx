import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { ArrowDown, ArrowRight, ArrowUpRight, ChevronRight, FileText, Film, History, LockKeyhole, Menu, Monitor, ScanLine, ShieldCheck, Video, X } from 'lucide-react';
import { ThemeControl } from '../components/theme/ThemeControl';
import '@fontsource/barlow-semi-condensed/latin-600.css';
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

// Hand-placed boxes for the illustrative hero photograph, in its 1376 × 768 pixels.
const sceneBoxes: [number, number, number, number, string?][] = [
  [475,506,142,174,'van'], [269,463,117,96,'car'], [449,357,72,57], [625,361,61,61,'car'],
  [596,286,43,34], [722,257,54,77,'truck'], [642,214,43,44], [886,229,56,70],
  [927,275,147,152,'truck'], [1158,326,46,36,'car']
];

// Corner brackets around a box.
const brackets = (x: number, y: number, w: number, h: number) => {
  const c = Math.min(16, w / 3, h / 3);
  return `M${x} ${y+c}V${y}H${x+c} M${x+w-c} ${y}H${x+w}V${y+c} M${x+w} ${y+h-c}V${y+h}H${x+w-c} M${x+c} ${y+h}H${x}V${y+h-c}`;
};

const rise = (i: number) => ({ 'data-rise': true, style: { '--i': i } as CSSProperties });

export function Landing() {
  const [overlay, setOverlay] = useState(true);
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
          <h1><span><span>Track vehicles.</span></span> <span><span>Review traffic.</span></span></h1>
          <div className="vgn-hero-lede">
            <p>Follow cars, trucks, buses and motorcycles across live cameras or recorded video in your browser.</p>
            <div className="vgn-hero-actions">
              <a href="/register" className="vgn-button vgn-button-accent">Get started <ArrowUpRight size={17}/></a>
              <a href="#platform" className="vgn-text-action">Explore the workspace <ArrowDown size={16}/></a>
            </div>
          </div>
        </div>
        <figure className="vgn-hero-demo vgn-shell">
          <div className="vgn-scene">
            <img src="/signin_hero.jpg" fetchPriority="high" decoding="async"
              alt="Traffic camera overlooking a multilane highway"/>
            <svg viewBox="0 0 1376 768" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
              {sceneBoxes.map(([x,y,w,h,label]) => <g key={x} style={{ '--delay': `${(.7 + x / 1376 * 2).toFixed(2)}s` } as CSSProperties}>
                <path d={brackets(x,y,w,h)}/>
                {label && <><rect x={x} y={y-24} width={label.length * 9 + 14} height="19" rx="3"/><text x={x+7} y={y-10}>{label}</text></>}
              </g>)}
            </svg>
            <span className="vgn-scan" aria-hidden="true"/>
          </div>
          <figcaption><span>Traffic monitoring</span><span>Illustrative scene and overlay</span></figcaption>
        </figure>
      </section>

      <section className="vgn-section vgn-shell vgn-reveal" id="platform">
        <div className="vgn-product-showcase">
          <div className="vgn-product-heading">
            <h2>Review a motorway frame</h2>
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
            <a href="/register" className="vgn-text-action">Open the workspace <ArrowRight size={16}/></a>
          </div>
          <div className="vgn-feature-strip" aria-label="Analysis capabilities">
            <div {...rise(0)}><ScanLine size={25} strokeWidth={1.5} aria-hidden="true"/><div><h3>Vehicle detection</h3><p>Identify vehicle classes in the footage.</p></div></div>
            <div {...rise(1)}><History size={25} strokeWidth={1.5} aria-hidden="true"/><div><h3>Movement tracking</h3><p>Follow vehicle tracks across consecutive frames.</p></div></div>
            <div {...rise(2)}><FileText size={25} strokeWidth={1.5} aria-hidden="true"/><div><h3>Structured findings</h3><p>Keep session summaries and export observations for further review.</p></div></div>
          </div>
        </div>
      </section>

      <section className="vgn-capabilities vgn-section vgn-reveal" id="capabilities">
        <div className="vgn-shell">
          <div className="vgn-section-heading vgn-source-heading">
            <div><h2>Choose a source.</h2></div>
          </div>
          <div className="vgn-source-grid">
            <article {...rise(0)}><Film size={28} strokeWidth={1.5}/><div><h3>Recorded video</h3><p>Open a local recording and inspect traffic at your own pace.</p></div></article>
            <article {...rise(1)}><Video size={28} strokeWidth={1.5}/><div><h3>Live camera</h3><p>Connect a supported camera with your browser's permission.</p></div></article>
            <article {...rise(2)}><Monitor size={28} strokeWidth={1.5}/><div><h3>Browser tab</h3><p>Share a browser tab to analyze the video playing there.</p></div></article>
          </div>
        </div>
        <div className="vgn-shell vgn-capability-grid">
          <div><ScanLine size={28}/><h2>Review movement.</h2><p>Compare traffic by vehicle type and export observations from saved sessions.</p></div>
          <div><LockKeyhole size={27}/><h2>Keep control of footage.</h2><p>Detection runs in your browser. Saving an original on this device is optional. Cloud video backup requires explicit upload.</p></div>
        </div>
      </section>

      <section className="vgn-section vgn-shell vgn-reveal" id="workflow">
        <div className="vgn-section-heading"><h2>How it works</h2></div>
        <ol className="vgn-workflow">
          <li {...rise(0)}><h3>Choose a source</h3><p>Upload a recording or try the included motorway sample.</p></li>
          <li {...rise(1)}><h3>Inspect the scene</h3><p>Seek through the recording or slow playback to give the detector more time per second of footage.</p></li>
          <li {...rise(2)}><h3>Share your findings</h3><p>Review flagged observations and download a summary PDF or detailed records.</p></li>
        </ol>
      </section>

      <section className="vgn-records vgn-section vgn-reveal" id="records">
        <div className="vgn-shell">
          <div className="vgn-section-heading">
            <div><h2>Turn footage into findings.</h2></div>
            <p>The recording is only the beginning. Return to your sessions, inspect observations and keep your findings organized.</p>
          </div>
          <div className="vgn-record-grid">
            <article {...rise(0)}><History size={30} strokeWidth={1.5}/><h3>Session history</h3><p>Revisit saved analyses, vehicle classes and observed tracks.</p><span>History &amp; analytics</span></article>
            <article {...rise(1)}><ShieldCheck size={30} strokeWidth={1.5}/><h3>Human review</h3><p>Inspect flagged observations, then review, dismiss or reopen them.</p><span>Incident review</span></article>
            <article {...rise(2)}><FileText size={30} strokeWidth={1.5}/><h3>Export findings</h3><p>Download session summaries as PDF or CSV and review records as CSV.</p><span>Reports</span></article>
          </div>
        </div>
      </section>

      <section className="vgn-section vgn-shell vgn-reveal vgn-engine" id="technology">
        <div className="vgn-engine-copy">
          <h2>Intelligence, closer to the source.</h2>
          <p>VisionGuard uses YOLO11s and browser-based tracking to analyze traffic footage. Original recordings are not automatically uploaded for detection.</p>
          <a href="/register" className="vgn-text-action">Explore the workspace <ArrowRight size={16}/></a>
        </div>
        <div className="vgn-engine-diagram" aria-label="How browser analysis works">
          <div><span>01</span><Film size={24} strokeWidth={1.5}/><strong>Video input</strong><small>Recording or authorized capture</small></div>
          <ArrowDown size={19} aria-hidden="true"/>
          <div><span>02</span><ScanLine size={24} strokeWidth={1.5}/><strong>Browser inference</strong><small>YOLO11s and vehicle tracking</small></div>
          <ArrowDown size={19} aria-hidden="true"/>
          <div><span>03</span><FileText size={24} strokeWidth={1.5}/><strong>Session records</strong><small>Review, analytics and exports</small></div>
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
        <span className="vgn-lane" aria-hidden="true"/>
        <div className="vgn-shell">
          <div><h2>Ready to analyze?</h2><p className="vgn-cta-copy">Try the included footage or bring a recording of your own.</p></div>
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
