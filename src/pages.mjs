// The words on every page except articles. Edit here to change page copy.
import { SITE, ENDORSE, rule, eyebrow, pageHead, cta, postCard, form, crumbsLd, abs } from './site.mjs';

export const ROLES = [['investor', 'An investor or funder'], ['partner', 'A partner'], ['press', 'Press'], ['careers', 'Someone who wants to work at Hobia'], ['operator', 'A business owner'], ['other', 'Someone else']];
const arch = '<svg class="arch" viewBox="0 0 200 320" aria-hidden="true" focusable="false"><path d="M0 320V100a100 100 0 0 1 200 0V320z" fill="currentColor"/></svg>';

const phaneumPanel = (long = false) => `<article class="phn" id="phaneum">
  <div><p class="phn__name">Phaneum.</p><div class="phn__end">${ENDORSE}</div></div>
  <div class="phn__body"><h3>One system for shops and restaurants</h3>
  <p>Phaneum brings point of sale, inventory, staff and reporting into one place, so an owner can see the whole business from a single screen.${long ? ' It is built for retailers and restaurants in Nigeria first, with more trades to follow.' : ''}</p>
  ${long ? '<ul class="ticks"><li>Sell at the counter and see stock move as you do</li><li>Know who sold what, on which shift</li><li>Read the day, the week and the month in plain reports</li><li>Run one branch or several from the same account</li></ul><p class="phn__status">Launching in 2027</p>' : ''}
  <a class="btn btn--phn" href="${SITE.phaneumUrl}" rel="noopener">Visit phaneum.com</a></div>
</article>`;
const maidtrack = `<article class="card soon" id="maidtrack"><p class="tag">In development</p><h3>MaidTrack</h3><p>Software for home-services businesses. We will say more when it is ready to use.</p></article>`;

export const pages = posts => [
  // ── home ──
  { path: '/', title: `${SITE.name}: ${SITE.descriptor}`, description: SITE.description, bodyClass: 'home',
    body: `<section class="hero"><div class="wrap hero__in"><div class="hero__txt">${eyebrow(SITE.descriptor)}
<h1>We build the software African businesses run on.</h1>
<p class="lead">Hobia is the company behind Phaneum. We prepare everything in advance, so running a business feels effortless.</p>
<p class="hero__cta"><a class="btn btn--mint" href="/companies/">See our companies</a><a class="link" href="/about/">Who we are</a></p></div>
<div class="hero__art">${arch}</div></div></section>

<section class="sec"><div class="wrap">${rule}${eyebrow('How we work')}
<h2 class="xl">Hospitality is our manner, not our market.</h2>
<p class="lead narrow">A good host prepares everything before the guest arrives, stays in the background, and makes sure nothing is the guest's problem. We treat every business that way.</p>
<div class="g3"><div><h3>Ready on day one</h3><p>Set-up is our work, not the owner's. The software arrives configured for the trade it serves.</p></div>
<div><h3>Built for here</h3><p>Designed in Lagos for real trading conditions: patchy networks, power cuts and busy counters.</p></div>
<div><h3>Quiet by design</h3><p>The product gets the attention. Hobia stays in the background and keeps everything working.</p></div></div></div></section>

<section class="sec sec--white"><div class="wrap">${rule}${eyebrow('The problem we work on')}
<div class="split"><h2>Four tools, and none of them talk to each other.</h2>
<div><p>A till from one company. Stock in a notebook. Staff hours in a chat group. Accounts in a spreadsheet only one person understands.</p><p>Nothing connects, so nothing agrees, and the owner spends the last week of every month working out what happened. We build one system instead.</p></div></div></div></section>

<section class="sec"><div class="wrap">${rule}${eyebrow('Our companies')}<h2>Products with their own names, on one foundation.</h2>
<div class="cos">${phaneumPanel()}${maidtrack}</div><p><a class="link" href="/companies/">More about our companies</a></p></div></section>

${posts.length ? `<section class="sec sec--white"><div class="wrap">${rule}${eyebrow('Insights')}<h2>What we are learning</h2><div class="g3 posts">${posts.slice(0, 3).map(postCard).join('')}</div><p><a class="link" href="/insights/">All insights</a></p></div></section>` : ''}
${cta('Investor, partner or press?', 'Tell us who you are and what you need. We reply within a couple of working days.')}` },

  // ── companies ──
  { path: '/companies/', title: 'Our companies', description: 'Hobia builds and owns software products for African commerce. Phaneum is one system for shops and restaurants. MaidTrack is in development.',
    graph: [crumbsLd([['Home', '/'], ['Companies', '/companies/']]), { '@type': 'SoftwareApplication', name: 'Phaneum', url: SITE.phaneumUrl, applicationCategory: 'BusinessApplication', operatingSystem: 'Web, Android', description: 'One system for point of sale, inventory, staff and reporting in shops and restaurants.', publisher: { '@id': abs('/#organization') } }],
    body: `${pageHead('Our companies', 'Each product has its own name. Hobia stands behind all of them.', 'Customers meet the product. Hobia is the company that builds it, funds it and answers for it.')}
<section class="sec"><div class="wrap">${phaneumPanel(true)}<div class="cos cos--one">${maidtrack}</div></div></section>
<section class="sec sec--white"><div class="wrap">${rule}${eyebrow('Why separate names')}<div class="split"><h2>A shop owner should only need to know one name.</h2>
<div><p>Merchants choose a product, not a parent company. So each product has its own identity, its own website and its own support.</p><p>Hobia is where the products meet: shared engineering, shared standards, one team that answers to investors, partners and regulators. Every product carries the same line beneath its name: A Hobia company.</p></div></div></div></section>
${cta('Running a shop or a restaurant?', 'Phaneum is the product for you. Its own site has the details.', 'Go to phaneum.com', SITE.phaneumUrl)}` },

  // ── about ──
  { path: '/about/', title: 'About Hobia', description: 'Hobia is a Lagos technology company that builds software for African commerce. The name blends hospitality, business and intelligent automation.', ldType: 'AboutPage',
    graph: [crumbsLd([['Home', '/'], ['About', '/about/']])],
    body: `${pageHead('About', 'Hobia is the host.', 'We are a technology company in Lagos. We build the software African businesses run on, and we try to behave the way a good host does.')}
<section class="sec"><div class="wrap split"><div>${rule}${eyebrow('The name')}<h2>Where "Hobia" comes from</h2></div>
<div><p class="blend"><b>HO</b>spitality + <b>B</b>usiness + <b>I</b>ntelligent <b>A</b>utomation</p><p>We say it HOH-bee-ah.</p><p>Hospitality is how we work, not the industry we serve. The idea holds for a restaurant, a pharmacy, a retail chain or a distributor equally. Whoever the business is, the software should be ready before they arrive and should never become their problem.</p></div></div></section>
<section class="sec sec--white"><div class="wrap">${rule}${eyebrow('What we believe')}<div class="g3">
<div><h3>Software should be prepared</h3><p>An owner should not have to become a technician. We do the set-up, the migration and the thinking in advance.</p></div>
<div><h3>Built here, for here</h3><p>We design for the conditions our customers trade in, not for a demo room somewhere else.</p></div>
<div><h3>Say what is ready</h3><p>We tell customers and partners what works today and what does not yet. A host does not promise a room that is not made up.</p></div></div></div></section>
<section class="sec"><div class="wrap split"><div>${rule}${eyebrow('The company')}<h2>Facts</h2></div>
<div><dl class="facts"><div><dt>Legal name</dt><dd>${SITE.legalName}</dd></div><div><dt>Registration</dt><dd>${SITE.rc}, Corporate Affairs Commission, Nigeria</dd></div><div><dt>Office</dt><dd>${SITE.street}, ${SITE.city}, ${SITE.region}, ${SITE.countryName}</dd></div><div><dt>Leadership</dt><dd>Olubukola Adeboye, Founder &amp; CEO<br>Rotimi Akinpitansoye, Director</dd></div><div><dt>Products</dt><dd><a href="/companies/#phaneum">Phaneum</a>. MaidTrack is in development.</dd></div><div><dt>Contact</dt><dd><a href="mailto:${SITE.email}">${SITE.email}</a></dd></div></dl></div></div></section>
${cta('Want to know more?', 'Investors, partners and press can reach us directly.')}` },

  // ── careers ──
  { path: '/careers/', title: 'Careers', description: 'Work at Hobia. We are a small team in Lagos building software for African commerce. There are no open roles today, but we read every introduction.',
    graph: [crumbsLd([['Home', '/'], ['Careers', '/careers/']])],
    body: `${pageHead('Careers', 'Build software people run their businesses on.', 'We are a small team in Lagos. We hire slowly and for a long time.')}
<section class="sec"><div class="wrap split"><div>${rule}${eyebrow('Open roles')}<h2>None today</h2></div>
<div><p>We have no open roles right now. That changes, and when it does the roles are listed here first.</p><p>If you build or sell software for businesses and like the way we work, introduce yourself. Tell us what you have made and what you would want to do here. We read every introduction.</p><p><a class="btn btn--green" href="#write">Introduce yourself</a></p></div></div></section>
<section class="sec sec--white"><div class="wrap">${rule}${eyebrow('How we work')}<div class="g3">
<div><h3>Small and senior</h3><p>A few people who own their work from idea to release. No layers to wait for.</p></div>
<div><h3>Close to the counter</h3><p>We spend time in the shops and kitchens that use what we build. That is where the work is judged.</p></div>
<div><h3>Plain and direct</h3><p>We write things down, say what is ready and what is not, and give the reason when we ask for something.</p></div></div></div></section>
<section class="sec" id="write"><div class="wrap split"><div>${rule}${eyebrow('Introduce yourself')}<h2>Write to us</h2><p>Or email <a href="mailto:${SITE.email}">${SITE.email}</a>.</p></div><div>${form('careers', [ROLES[3], ...ROLES.filter((_, i) => i !== 3)])}</div></div></section>` },

  // ── contact ──
  { path: '/contact/', title: 'Contact', description: 'Contact Hobia in Lagos, Nigeria. Investors, partners and press can write to us here. Shops and restaurants should visit Phaneum.', ldType: 'ContactPage',
    graph: [crumbsLd([['Home', '/'], ['Contact', '/contact/']])],
    body: `${pageHead('Contact', 'Talk to us.', 'Tell us who you are and what you need. We reply within a couple of working days.')}
<section class="sec"><div class="wrap split split--form"><div>${rule}${eyebrow('Direct')}
<dl class="facts"><div><dt>Email</dt><dd><a href="mailto:${SITE.email}">${SITE.email}</a></dd></div><div><dt>Phone</dt><dd><a href="tel:${SITE.phone.replace(/\s/g, '')}">${SITE.phone}</a></dd></div><div><dt>Office</dt><dd>${SITE.street}<br>${SITE.city}, ${SITE.region}, ${SITE.countryName}</dd></div></dl>
<div class="card note"><h3>Running a shop or a restaurant?</h3><p>Phaneum is the product for you, and its own team will look after you.</p><p><a class="link" href="${SITE.phaneumUrl}" rel="noopener">Go to phaneum.com</a></p></div></div>
<div>${form('contact', ROLES)}</div></div></section>` },

  // ── 404 ──
  { path: '/404.html', title: 'Page not found', description: 'This page does not exist.', noindex: true, noSitemap: true,
    body: `${pageHead('404', 'This page is not here.', 'The address may be old or mistyped.')}<section class="sec"><div class="wrap"><p><a class="btn btn--green" href="/">Go to the home page</a></p></div></section>` },
];
