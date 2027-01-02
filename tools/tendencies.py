"""Builds public/tend.json: how each NFL team plays, defends, and what it allows by position.

Data: nflverse play-by-play (CC-BY 4.0) and FTN charting / participation ("FTN Data via nflverse", CC-BY-SA 4.0).
Run: python tools/tendencies.py            (needs pandas, pyarrow)
"""
import datetime as dt, io, json, pathlib, sys, urllib.error, urllib.request
import pandas as pd

BASE = 'https://github.com/nflverse/nflverse-data/releases/download/'
OUT = pathlib.Path(__file__).resolve().parent.parent / 'public' / 'tend.json'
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
            'game_id', 'play_id', 'week', 'season_type', 'posteam', 'defteam', 'play_type', 'qb_dropback', 'qb_kneel',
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
    today = dt.date.today()
    if OUT.exists():
        old = json.loads(OUT.read_text())
        when = old.pop('updated', '2000-01-01')
        # a fresh date once a month keeps GitHub from switching the schedule off in the off-season
        if old == json.loads(json.dumps(new)) and (today - dt.date.fromisoformat(when)).days < 30:
            return print('No change.')
    OUT.write_text(json.dumps({'updated': str(today), **new}, separators=(',', ':')))
    print('Wrote', OUT, OUT.stat().st_size, 'bytes, season', year, 'week', new['week'])


main()
