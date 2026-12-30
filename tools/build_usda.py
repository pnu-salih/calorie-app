"""Build data/usda.json from two USDA FoodData Central CSV folders (public data).
usage: python -I tools/build_usda.py <sr_legacy_dir> <fndds_dir> <out.json>"""
import csv, json, math, re, sys, collections
JUNK = re.compile(r'guideline|inch\b(?! diam)|refuse|yield|not eaten|surface|NS as to|100 calorie|^\S+ (lb|oz|fl oz|g|gram|ml|quart|gallon|pint)s?\b', re.I)
BULK = re.compile(r'^\S+ (cup|tbsp|tablespoon|tsp|teaspoon|serving|package|jar|container|roast|recipe|loaf|quart|bag|box|unit)|container|package|serving', re.I)
def label_of(s, food):
    s = re.sub(r', NFS\b', '', s).strip()
    s = s.replace('medium or regular slice', 'slice').replace('large or thick slice', 'thick slice').replace('small or thin/very thin slice', 'thin slice')
    s = re.sub(r'\btablespoon', 'tbsp', s); s = re.sub(r'\bteaspoon', 'tsp', s)
    head = food.split(',')[0].strip().lower()
    if ' ' not in head and re.fullmatch(r'1 (extra |very )?(small|medium|large|regular|jumbo|miniature|whole)', s):     # "1 large" -> "1 large egg"
        one = head[:-3] + 'y' if head.endswith('ies') else head[:-2] if re.search(r'(oes|ches|shes)$', head) else head[:-1] if head.endswith('s') and not head.endswith('ss') else head
        s += ' ' + one
    return s
def pick(food, raw):
    """Things people count (egg, slice) first, then cups and spoons. Weights are left out: the app always accepts grams."""
    typ = next((g for l, g in raw if l == 'Quantity not specified'), None); seen = set(); out = []
    for i, (l, g) in enumerate(raw):
        if l == 'Quantity not specified' or g < .5 or JUNK.search(l): continue
        l = label_of(l, food)
        if l.lower() in seen: continue
        seen.add(l.lower()); off = abs(math.log(g / typ)) if typ else 0
        if off > .03 and re.match(r'1 (piece|slice)\b', l): off = max(.04, off - .7)   # people count pieces
        small = 'miniature' in l or 'snack-size' in l
        size = 0 if re.search(r'medium|regular', l) else 1 if 'large' in l and 'extra' not in l else 2
        # FNDDS says what people typically eat; a countable unit of that weight is the best default
        rank = (0 if typ and off < .03 and not BULK.search(l) else 1 if typ and off < .03 else 2 if not BULK.search(l) and not small else 3, off, size if not typ else 0, len(l), i)
        out.append((rank, [l, num(round(g, 1))]))
    out = [p for _, p in sorted(out)][:6]
    if typ and not any(abs(g - typ) < typ * .03 for _, g in out): out.insert(1 if out else 0, ['1 serving', num(round(typ, 1))])
    return out[:6]
# key: (SR nutrient id, FNDDS nutrient number)
N = {'kcal':(1008,208),'protein':(1003,203),'fat':(1004,204),'carbs':(1005,205),'fiber':(1079,291),
     'sugar':(2000,269),'satfat':(1258,606),'sodium':(1093,307),'potassium':(1092,306),'calcium':(1087,301),
     'iron':(1089,303),'magnesium':(1090,304),'zinc':(1095,309),'vitA':(1106,320),'vitC':(1162,401),
     'vitD':(1114,328),'vitB12':(1178,418)}
keys = list(N); out = []; seen = set()
rows = lambda d, f: csv.DictReader(open(f'{d}/{f}.csv', encoding='utf-8'))
num = lambda x: int(x) if x == int(x) else x
for d in (sys.argv[2], sys.argv[1]):            # prepared dishes first, then raw/basic foods
    ids = {}
    for i, k in enumerate(keys):
        for v in N[k]: ids[str(v)] = i
    units = {r['id']: r['name'] for r in rows(d, 'measure_unit')}
    foods = {r['fdc_id']: r['description'] for r in rows(d, 'food')}
    nut = collections.defaultdict(lambda: [None]*len(keys)); por = collections.defaultdict(list)
    for r in rows(d, 'food_nutrient'):
        i = ids.get(r['nutrient_id'])
        if i is not None and r['amount']: nut[r['fdc_id']][i] = num(round(float(r['amount']), 2))
    for r in rows(d, 'food_portion'):
        g = float(r['gram_weight'] or 0)
        if g <= 0: continue
        label = r['portion_description']
        if not label:
            u = units.get(r['measure_unit_id'], '')
            u = '' if u == 'undetermined' else u
            label = ' '.join(x for x in (f"{float(r['amount'] or 1):g}", u, r['modifier']) if x)
        por[r['fdc_id']].append([label, g])
    for i, name in foods.items():
        if nut[i][0] is None or name.lower() in seen: continue
        seen.add(name.lower()); out.append([name, nut[i], pick(name, por[i])])
json.dump({'source':'USDA FoodData Central: SR Legacy 2018-04, FNDDS 2024-10-31','keys':keys,'foods':out},
          open(sys.argv[3], 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(len(out), 'foods')
