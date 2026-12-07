import json,random,sys
d=json.load(open('ornaments.json')); orn=d['ornaments']; lid=d['lid']
W,H=3200,2400
defs='''<defs>
<filter id="lift" x="-10%" y="-10%" width="120%" height="125%"><feDropShadow dx="0.5" dy="1.1" stdDeviation="0.9" flood-color="#000" flood-opacity="0.45"/></filter>
<filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.012 0.55" numOctaves="3" seed="7" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0.16  0 0 0 0 0.10  0 0 0 0 0.05  0.9 0 0 0 -0.32" result="g"/><feComposite in="g" in2="SourceAlpha" operator="in" result="gi"/><feBlend in="gi" in2="SourceGraphic" mode="multiply"/></filter>
<filter id="ribbonShade" x="-60%" y="-20%" width="220%" height="140%"><feDropShadow dx="3" dy="5" stdDeviation="4" flood-color="#000" flood-opacity="0.5"/></filter>
<filter id="blur40"><feGaussianBlur stdDeviation="38"/></filter>
<filter id="blur90"><feGaussianBlur stdDeviation="90"/></filter>
<filter id="cast" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="26"/></filter>
<radialGradient id="bgA" cx="50%" cy="46%" r="75%"><stop offset="0" stop-color="#3a2a22"/><stop offset="0.55" stop-color="#1f1512"/><stop offset="1" stop-color="#0c0807"/></radialGradient>
<radialGradient id="glow" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#ffd9a0" stop-opacity="0.55"/><stop offset="1" stop-color="#ffd9a0" stop-opacity="0"/></radialGradient>
<linearGradient id="ribbon" x1="0" x2="1"><stop offset="0" stop-color="#7d1f20"/><stop offset="0.35" stop-color="#d4524d"/><stop offset="0.6" stop-color="#b03330"/><stop offset="1" stop-color="#6e1a1b"/></linearGradient>
<linearGradient id="gold" x1="0" x2="1"><stop offset="0" stop-color="#8a6a2a"/><stop offset="0.5" stop-color="#e9c877"/><stop offset="1" stop-color="#8a6a2a"/></linearGradient>
<filter id="tableGrain"><feTurbulence type="fractalNoise" baseFrequency="0.0016 0.045" numOctaves="4" seed="11" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0.25  0 0 0 0 0.15  0 0 0 0 0.08  0.8 0 0 0 -0.3"/><feBlend in2="SourceGraphic" mode="multiply"/></filter>
<radialGradient id="vig" cx="50%" cy="50%" r="72%"><stop offset="0.55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.55"/></radialGradient>
</defs>'''
def hang(i,x,y,s,rot,ribbon="ribbon"):
    b=orn[i]['bounds']
    hx,hy=x,y+(b['minY']+4.5)*s          # the centre of the hanger hole
    k=hy-17*s                              # where the loop closes, under the bow
    px,py=x,-400                           # the ornament swings from a point far above it
    edge="#4f1112" if ribbon=="ribbon" else "#5c4418"
    cord=1.05*s
    # A loop of ribbon through the hole: one side passes behind the wooden ring and one in front of it.
    def side(d):
        return f'M{hx+d*0.35*s} {hy+0.4*s} C{hx+d*6.5*s} {hy-5*s} {hx+d*4.2*s} {k+3*s} {hx} {k}'
    def stroke(d):
        return f'<path d="{side(d)}" fill="none" stroke="{edge}" stroke-width="{cord+3}" stroke-linecap="round"/><path d="{side(d)}" fill="none" stroke="url(#{ribbon})" stroke-width="{cord}" stroke-linecap="round"/>'
    back=stroke(-1)+f'<path d="{side(-1)}" fill="none" stroke="#000" stroke-width="{cord}" opacity="0.25" stroke-linecap="round"/>'
    front=f'<g filter="url(#ribbonShade)">{stroke(1)}</g>'
    # The band it hangs by, and a bow where the loop is tied to it.
    w=3.0*s
    main=f'<rect x="{hx-0.5*w}" y="-420" width="{w}" height="{k+420}" fill="url(#{ribbon})" stroke="{edge}" stroke-width="2"/>'
    def wing(d):
        return f'M{hx} {k} C{hx+d*3*s} {k-6.5*s} {hx+d*10.5*s} {k-5.5*s} {hx+d*10*s} {k-0.5*s} C{hx+d*9.5*s} {k+3.5*s} {hx+d*3*s} {k+2.5*s} {hx} {k} Z'
    def tail(d):
        return f'M{hx} {k} L{hx+d*5.2*s} {k+9*s} L{hx+d*2.6*s} {k+8.2*s} L{hx+d*1.6*s} {k+10*s} L{hx-d*0.6*s} {k+1*s} Z'
    def fold(d):
        return f'M{hx+d*1.2*s} {k-0.2*s} C{hx+d*4*s} {k-2.6*s} {hx+d*7.5*s} {k-2.6*s} {hx+d*8.6*s} {k-0.6*s}'
    bow=''.join(f'<path d="{tail(d)}" fill="url(#{ribbon})" stroke="{edge}" stroke-width="2"/>' for d in (-1,1))
    bow+=''.join(f'<path d="{wing(d)}" fill="url(#{ribbon})" stroke="{edge}" stroke-width="2"/><path d="{fold(d)}" fill="none" stroke="{edge}" stroke-width="2" opacity="0.55"/>' for d in (-1,1))
    bow+=f'<rect x="{hx-1.5*s}" y="{k-1.9*s}" width="{3*s}" height="{3.8*s}" rx="{0.9*s}" fill="url(#{ribbon})" stroke="{edge}" stroke-width="2"/>'
    return f'''<g transform="rotate({rot} {px} {py})">
{main}{back}
<g transform="translate({x+26} {y+44}) scale({s})" opacity="0.5" filter="url(#cast)"><circle cx="0" cy="-2" r="46" fill="#000"/></g>
<g transform="translate({x} {y}) scale({s})">{orn[i]['svg']}</g>
{front}<g filter="url(#ribbonShade)">{bow}</g></g>'''
def coverA():
    random.seed(4)
    bok=''.join(f'<circle cx="{random.randint(0,W)}" cy="{random.randint(0,1500)}" r="{random.randint(50,190)}" fill="{random.choice(["#ffcf8a","#ffe2b0","#f7b267","#fff1d6"])}" opacity="{random.uniform(0.05,0.16):.2f}"/>' for _ in range(34))
    body=f'<rect width="{W}" height="{H}" fill="url(#bgA)"/><g filter="url(#blur40)">{bok}</g><ellipse cx="1600" cy="1250" rx="1300" ry="1000" fill="url(#glow)" opacity="0.35"/>'
    # Flying Horse North as the live studio draws it: holes 3 and 15 at the edges, 6 and 13 behind, 14 in front (indexes are hole numbers less one).
    body+=hang(2,330,1700,8.2,5,"gold")+hang(14,2880,1760,8.2,-5,"gold")
    body+=hang(5,830,1180,10.6,-6)+hang(12,2380,1240,10.6,6)
    body+=hang(13,1600,1420,16.4,0)
    body+=f'<rect width="{W}" height="{H}" fill="url(#vig)"/>'
    return body
def flat(i,x,y,s,rot):
    return f'<g transform="translate({x} {y}) rotate({rot})"><g transform="translate(34 52) scale({s})" opacity="0.42" filter="url(#cast)"><circle cx="0" cy="-2" r="46" fill="#000"/></g><g transform="scale({s})">{orn[i]["svg"]}</g></g>'
def coverB():
    body=f'<rect width="{W}" height="{H}" fill="#c9a676"/><rect width="{W}" height="{H}" fill="#c9a676" filter="url(#tableGrain)"/>'
    body+=''.join(f'<rect x="0" y="{y}" width="{W}" height="5" fill="#5a3d24" opacity="0.35"/>' for y in (610,1215,1820))
    # the box lid, lower left, turned a little
    # Everything at one scale, as it would lie on a table.
    lb=lid['bounds']; s=8.2
    body+=f'<g transform="translate(860 1800) rotate(-7)"><g transform="translate(40 60)" opacity="0.4" filter="url(#cast)"><rect x="{lb["minX"]*s}" y="{lb["minY"]*s}" width="{(lb["maxX"]-lb["minX"])*s}" height="{(lb["maxY"]-lb["minY"])*s}" rx="30" fill="#000"/></g><g transform="scale({s})">{lid["svg"]}</g></g>'
    body+=flat(5,470,560,s,-8)+flat(2,1240,420,s,5)+flat(16,2700,520,s,7)+flat(12,2720,1500,s,-6)+flat(14,2000,2020,s,9)
    body+=flat(13,1750,1150,s,-3)
    body+=f'<rect width="{W}" height="{H}" fill="url(#vig)" opacity="0.6"/>'
    return body
for name,fn in (("a",coverA),("b",coverB)):
    open(f'cover-{name}.html','w').write(f'<!doctype html><meta charset="utf-8"><style>html,body{{margin:0;background:#000}}svg{{display:block}}</style><svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">{defs}{fn()}</svg>')
