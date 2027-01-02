"""Builds two small files the page reads.
public/tend.json   how each NFL team plays, defends, and what it allows by position
public/roles.json  each player's depth chart spot, snaps and per-game numbers, used to explain injuries

Data: nflverse play-by-play (CC-BY 4.0) and FTN charting / participation ("FTN Data via nflverse", CC-BY-SA 4.0).
Run: python tools/tendencies.py            (needs pandas, pyarrow)
"""
import datetime as dt, io, json, pathlib, sys, urllib.error, urllib.request
import pandas as pd

BASE = 'https://github.com/nflverse/nflverse-data/releases/download/'
PUBLIC = pathlib.Path(__file__).resolve().parent.parent / 'public'
ESPN = {'LA': 'LAR', 'WAS': 'WSH'}  # the site uses ESPN's team codes
MIN_WEEKS = 4  # before this a new season says too little, so the last one is used

# How much of a defense's past extra yards carried into its next game, 2022-2026 (weeks 7-17, 1,598 team games).
CARRY = {'QB': .45, 'RB': .5, 'WR': .4, 'TE': .3}


def load(path, cols=None):
    try:
        with urllib.request.urlopen(BASE + path, timeout=120) as r:
            return pd.read_parquet(io.BytesIO(r.read()), columns=cols)
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise


def season_plays():
    now = dt.date.today()
    year = now.year if now.month >= 9 else now.year - 1
    for y in (year, year - 1):
        p = load(f'pbp/play_by_play_{y}.parquet', [
            'game_id', 'game_date', 'play_id', 'week', 'season_type', 'posteam', 'defteam', 'play_type', 'qb_dropback', 'qb_kneel',
            'qb_spike', 'two_point_attempt', 'air_yards', 'pass_location', 'run_gap', 'run_location', 'pass_oe',
            'passing_yards', 'rushing_yards', 'receiving_yards', 'receiver_player_id', 'rusher_player_id'])
        if p is not None and p.week.nunique() >= MIN_WEEKS:
            return y, p[p.posteam.notna()]
    sys.exit('No season with enough games.')


def positions(y):
    r = load(f'rosters/roster_{y}.parquet', ['gsis_id', 'position']).dropna().drop_duplicates('gsis_id')
    return r.set_index('gsis_id').position.replace({'FB': 'RB', 'HB': 'RB'})


def ranked(s, digits=3):
    """{team: [value, rank]} where rank 1 is the most."""
    k = s.rank(ascending=False, method='min')
    return {t: [round(float(v), digits), int(k[t])] for t, v in s.items() if pd.notna(v)}


def save(name, new):
    out, today = PUBLIC / name, dt.date.today()
    if out.exists():
        old = json.loads(out.read_text())
        when = old.pop('updated', '2000-01-01')
        # a fresh date once a month keeps GitHub from switching the schedule off in the off-season
        if old == json.loads(json.dumps(new)) and (today - dt.date.fromisoformat(when)).days < 30:
            return print('No change:', name)
    out.write_text(json.dumps({'updated': str(today), **new}, separators=(',', ':')))
    print('Wrote', name, out.stat().st_size, 'bytes, week', new['week'])


SPECIAL = {'PK', 'P', 'H', 'PR', 'KR', 'LS'}
OFFENSE = {'QB', 'RB', 'FB', 'WR', 'TE', 'LT', 'LG', 'C', 'RG', 'RT'}


def roles(year, plays):
    """Depth chart spot, snap share and per-game numbers for every player on a roster."""
    r = load(f'rosters/roster_{year}.parquet', ['gsis_id', 'espn_id', 'pfr_id', 'full_name', 'team', 'status', 'position', 'depth_chart_position'])
    d = load(f'depth_charts/depth_charts_{year}.parquet', ['dt', 'team', 'espn_id', 'player_name', 'pos_abb', 'pos_rank'])
    snaps = load(f'snap_counts/snap_counts_{year}.parquet', ['week', 'player', 'pfr_player_id', 'team', 'offense_snaps', 'defense_snaps', 'offense_pct', 'defense_pct', 'st_pct'])
    alias = snaps.drop_duplicates('pfr_player_id').set_index('pfr_player_id').player
    # both files carry ESPN's id, which is the one the page uses; the league's own id is blank for some players
    for x in (r, d):
        x['espn_id'] = x.espn_id.astype(str).str.replace(r'\.0$', '', regex=True).replace({'nan': None, 'None': None, '<NA>': None, '': None})
    named = d.dropna(subset=['espn_id']).drop_duplicates(['player_name', 'team']).set_index(['player_name', 'team']).espn_id
    d = d.dropna(subset=['espn_id'])
    known = {t: set(g.espn_id) for t, g in d.groupby('team')}
    # the depth chart comes from ESPN, so its id wins when the roster's is blank or belongs to someone else with that name
    r['espn_id'] = [e if e and e in known.get(t, ()) else named.get((n, t)) or named.get((alias.get(p), t)) or e
                    for e, n, t, p in zip(r.espn_id, r.full_name, r.team, r.pfr_id)]
    r = r.dropna(subset=['espn_id'])
    r = r[~r.status.isin(['CUT', 'RET'])].drop_duplicates('espn_id')
    teams_of = snaps.groupby('pfr_player_id').team.nunique()
    snaps = snaps.assign(pct=snaps[['offense_pct', 'defense_pct']].max(axis=1)).merge(r, left_on=['pfr_player_id', 'team'], right_on=['pfr_id', 'team'])
    stats = load(f'stats_player/stats_player_week_{year}.parquet')
    d['day'] = d.dt.str[:10]
    day = plays.groupby(['posteam', 'week']).game_date.first()
    weeks = {t: sorted(g.index.get_level_values(1)) for t, g in day.groupby(level=0)}
    d = d.assign(sp=d.pos_abb.isin(SPECIAL)).sort_values(['day', 'sp', 'pos_rank'])
    listed = {k: g for k, g in d.groupby(['espn_id', 'team'])}
    three_four = set(d[(d.dt == d.groupby('team').dt.transform('max')) & (d.pos_abb == 'LILB')].team)
    team_targets = stats.groupby(['team', 'week']).targets.sum()
    S, P = {k: g for k, g in snaps.groupby(['espn_id', 'team'])}, {k: g for k, g in stats.groupby(['player_id', 'team'])}
    out, wrong = {}, []
    for x in r.itertuples():
        key = (x.gsis_id, x.team)
        mine, chart = S.get((x.espn_id, x.team)), listed.get((x.espn_id, x.team))
        on = mine[mine.pct > 0] if mine is not None else None
        v = {}
        last = int(mine.week.max()) if mine is not None else None
        if chart is not None:
            # his spot when he last played, because injured players slide down the chart
            c = chart
            if last:
                then = chart[chart.day <= day[x.team, last]]
                c = then if len(then) else chart
            c = c[c.day == c.day.iloc[-1]]
            if on is not None and len(on):
                # a man listed on both sides of the ball counts as what he plays more
                attack = on.offense_snaps.sum() > on.defense_snaps.sum()
                side = c[~c.sp & (c.pos_abb.isin(OFFENSE) == attack)]
                other = c[~c.sp & (c.pos_abb.isin(OFFENSE) != attack)]
                c = side if len(side) else c
                if min(on.offense_snaps.sum(), on.defense_snaps.sum()) >= 20 and len(side) and (len(other) or x.position == 'WR'):
                    v['x'] = other.pos_abb.iloc[0] if len(other) else x.position
                    v['xp'] = round(float((on.defense_pct if attack else on.offense_pct).mean()), 2)
            v['s'], v['k'] = c.pos_abb.iloc[0], int(c.pos_rank.iloc[0])
            if on is not None and len(on) and v['s'] not in SPECIAL and (v['s'] in OFFENSE) != attack:
                wrong.append((x.full_name, v['s']))
            # in a 3-4 the outside linebackers are the pass rushers
            if v['s'] in ('WLB', 'SLB') and x.team in three_four and x.depth_chart_position not in ('ILB', 'MLB'):
                v['e'] = 1
        if last:
            v['l'], v['m'] = last, sum(w > last for w in weeks[x.team])
        if on is not None and len(on):
            g = len(on)
            v['g'], v['p'] = g, round(float(on.pct.mean()), 2)
            q = P.get(key)
            if q is not None:
                q = q[q.week.isin(on.week)]
                tot = q.sum(numeric_only=True)
                n = {'py': tot.passing_yards / g, 'pt': tot.passing_tds, 'pi': tot.passing_interceptions, 'ry': tot.rushing_yards / g,
                     'ca': tot.carries / g, 'ey': tot.receiving_yards / g, 're': tot.receptions / g, 'td': tot.rushing_tds + tot.receiving_tds,
                     'ts': tot.targets / max(1, sum(team_targets.get((x.team, w), 0) for w in on.week)),
                     'tk': (tot.def_tackles_solo + tot.def_tackle_assists) / g, 'sk': tot.def_sacks, 'in': tot.def_interceptions, 'pd': tot.def_pass_defended}
                v.update({k: round(float(a), 3 if k == 'ts' else 1) for k, a in n.items() if round(float(a), 3)})
                if 'x' in v:
                    # his defensive games, which the page's own feed leaves out
                    v['gm'] = [[ESPN.get(z.opponent_team, z.opponent_team), int(z.def_tackles_solo + z.def_tackle_assists), int(z.def_interceptions), int(z.def_pass_defended)]
                               for z in q.sort_values('week').itertuples()]
            if teams_of.get(x.pfr_id, 1) > 1:
                v['j'] = 1
        if mine is not None and v.get('s') == 'PK' and key in P:
            v['fm'], v['fa'] = int(P[key].fg_made.sum()), int(P[key].fg_att.sum())
        if v:
            out[str(x.espn_id)] = {'t': ESPN.get(x.team, x.team), **v}
    now = d[d.dt == d.groupby('team').dt.transform('max')]
    now = now[now.espn_id.isin(r[r.status == 'ACT'].espn_id)].sort_values('pos_rank')
    chart = {ESPN.get(t, t): {s: [[str(a), b, int(c)] for a, b, c in zip(q.espn_id, q.player_name, q.pos_rank)][:6] for s, q in g.groupby('pos_abb') if s not in SPECIAL - {'PK', 'P'}}
             for t, g in now.groupby('team')}
    if len(wrong) > 5:
        sys.exit(f'Listed on one side of the ball but plays the other: {wrong}')
    if len(chart) != 32 or len(out) < 1200:
        sys.exit(f'Unexpected roles: {len(chart)} teams, {len(out)} players.')
    return {'season': year, 'week': int(plays.week.max()), 'chart': chart, 'p': out}


def main():
    year, p = season_plays()
    f = load(f'ftn_charting/ftn_charting_{year}.parquet')
    pos = positions(year)
    p = p.assign(rp=p.receiver_player_id.map(pos), ru=p.rusher_player_id.map(pos))

    # --- yards by position, compared with what each opponent usually gains ---
    G = ['game_id', 'posteam', 'defteam']
    real = p[p.two_point_attempt != 1]
    games = real[real.play_type.isin(['pass', 'run'])].groupby(G).size().index
    got = pd.DataFrame({
        'QB': real.groupby(G).passing_yards.sum(),
        'RB': real[real.ru == 'RB'].groupby(G).rushing_yards.sum(),
        'WR': real[real.rp == 'WR'].groupby(G).receiving_yards.sum(),
        'TE': real[real.rp == 'TE'].groupby(G).receiving_yards.sum(),
    }).reindex(games).fillna(0).reset_index()
    K = ['QB', 'RB', 'WR', 'TE']
    usual = got.groupby('posteam')[K].mean()
    extra = got[K] - usual.loc[got.posteam].reset_index(drop=True)
    extra = extra.groupby(got.defteam).mean()
    allowed = got.groupby('defteam')[K].mean()

    # --- play calling, from charted plays only ---
    d = p.merge(f.drop(columns=['week', 'season']), left_on=['game_id', 'play_id'], right_on=['nflverse_game_id', 'nflverse_play_id'])
    d = d[d.play_type.isin(['pass', 'run']) & (d.qb_kneel != 1) & (d.qb_spike != 1) & (d.two_point_attempt != 1)]
    drop, run = d[d.qb_dropback == 1], d[d.qb_dropback != 1]
    thrown = drop[drop.air_yards.notna()]
    target = thrown[thrown.rp.isin(['WR', 'TE', 'RB'])]
    share = lambda df, flag, by='posteam': flag.astype(float).groupby(df[by]).mean()
    off = {
        'pass': share(d, d.qb_dropback == 1), 'over': d.groupby('posteam').pass_oe.mean() / 100,
        'under': share(d, d.qb_location == 'U'), 'motion': share(d, d.is_motion), 'rpo': share(d, d.is_rpo),
        'pa': share(drop, drop.is_play_action), 'screen': share(thrown, thrown.is_screen_pass),
        'deep': share(thrown, thrown.air_yards >= 20), 'mid': share(thrown, thrown.pass_location == 'middle'),
        'inside': share(run, (run.run_location == 'middle') | (run.run_gap == 'guard')),
        'tWR': share(target, target.rp == 'WR'), 'tTE': share(target, target.rp == 'TE'), 'tRB': share(target, target.rp == 'RB'),
    }
    dfn = {
        'blitz': share(drop, drop.n_blitzers > 0, 'defteam'), 'rush4': share(drop, drop.n_pass_rushers <= 4, 'defteam'),
        'stack': share(run, run.n_defense_box >= 8, 'defteam'), 'light': share(run, run.n_defense_box <= 6, 'defteam'),
    }

    # --- man and zone: only published after the season, so this is usually last year's ---
    cov, cov_year = {}, None
    for y in (year, year - 1):
        q = load(f'pbp_participation/pbp_participation_{y}.parquet', ['nflverse_game_id', 'play_id', 'defense_man_zone_type', 'defense_coverage_type'])
        if q is None:
            continue
        b = load(f'pbp/play_by_play_{y}.parquet', ['game_id', 'play_id', 'defteam'])
        q = q.merge(b, left_on=['nflverse_game_id', 'play_id'], right_on=['game_id', 'play_id'])
        q = q[q.defense_man_zone_type.isin(['MAN_COVERAGE', 'ZONE_COVERAGE'])]
        man = ranked(share(q, q.defense_man_zone_type == 'MAN_COVERAGE', 'defteam'))
        top = q[q.defense_coverage_type.astype(str).str.match(r'COVER_\d|2_MAN')].groupby('defteam').defense_coverage_type.value_counts(normalize=True)
        for t, v in man.items():
            cov[t] = {'man': v, 'top': [[c, round(float(n), 3)] for c, n in top[t].head(3).items()]}
        cov_year = y
        break

    O, D = {k: ranked(v) for k, v in off.items()}, {k: ranked(v) for k, v in dfn.items()}
    U, A, X = ({k: ranked(t[k], 1) for k in K} for t in (usual, allowed, extra))
    teams = {}
    for t in sorted(usual.index):
        teams[ESPN.get(t, t)] = {
            'off': {k: O[k][t] for k in O}, 'def': {k: D[k][t] for k in D},
            'usual': {k: U[k][t] for k in K}, 'allow': {k: [A[k][t][0], *X[k][t]] for k in K}, 'cov': cov.get(t)}
    if len(teams) != 32 or any(len(v['off']) != len(off) for v in teams.values()):
        sys.exit(f'Unexpected data: {len(teams)} teams.')

    new = {
        'season': year, 'week': int(p.week.max()), 'charted': int(f.week.max()), 'covSeason': cov_year, 'carry': CARRY,
        'avg': {**{k: round(float(v.mean()), 3) for k, v in {**off, **dfn}.items()}, **({'man': round(sum(c['man'][0] for c in cov.values()) / len(cov), 3)} if cov else {})},
        'credit': 'nflverse play-by-play (CC-BY 4.0); FTN Data via nflverse (CC-BY-SA 4.0)', 'teams': teams}
    save('tend.json', new)
    save('roles.json', roles(year, p))


main()
