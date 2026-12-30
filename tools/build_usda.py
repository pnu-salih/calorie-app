"""Build data/usda.json from two USDA FoodData Central CSV folders (public data).
usage: python -I tools/build_usda.py <sr_legacy_dir> <fndds_dir> <out.json>"""
import csv, json, sys, collections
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
        if label == 'Quantity not specified': por[r['fdc_id']].insert(0, ['typical portion', num(round(g, 1))])
        else: por[r['fdc_id']].append([label, num(round(g, 1))])
    for i, name in foods.items():
        if nut[i][0] is None or name.lower() in seen: continue
        seen.add(name.lower()); out.append([name, nut[i], por[i][:5]])
json.dump({'source':'USDA FoodData Central: SR Legacy 2018-04, FNDDS 2024-10-31','keys':keys,'foods':out},
          open(sys.argv[3], 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(len(out), 'foods')
