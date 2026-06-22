import json

dataset = []

def add_entry(lang, cat, reasoning, regex, acc, rej):
    dataset.append({
        "language": lang,
        "category": cat,
        "reasoning": reasoning,
        "regex": regex,
        "accepted_examples": [f"`{x}`" if x else "`epsilon`" for x in acc],
        "rejected_examples": [f"`{x}`" if x else "`epsilon`" for x in rej]
    })

# Length 1, 2, 3, 4 sequences
seqs = ['a', 'b', 'aa', 'ab', 'ba', 'bb', 'aaa', 'aab', 'aba', 'abb', 'baa', 'bab', 'bba', 'bbb',
        'aaaa', 'aaab', 'aaba', 'aabb', 'abaa', 'abab', 'abba', 'abbb', 
        'baaa', 'baab', 'baba', 'babb', 'bbaa', 'bbab', 'bbba', 'bbbb']

# 1. Starts with (30)
for p in seqs:
    alt = 'b' if p[0] == 'a' else 'a'
    rej_p = alt + p[1:]
    add_entry(
        lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid w \\text{{ starts with }} {p}\\}}$",
        cat="prefix",
        reasoning=[
            f"The string must begin exactly with the sequence '{p}'.",
            "After this prefix, any combination of 'a's and 'b's can follow."
        ],
        regex=f"{p}(a|b)*",
        acc=[p, p+'a', p+'b', p+'ab', p+'ba'],
        rej=['', alt, rej_p, rej_p+'a', 'b' if p=='a' else 'a']
    )

# 2. Ends with (30)
for s in seqs:
    alt = 'b' if s[-1] == 'a' else 'a'
    rej_s = s[:-1] + alt
    add_entry(
        lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid w \\text{{ ends with }} {s}\\}}$",
        cat="suffix",
        reasoning=[
            f"The string must end exactly with the sequence '{s}'.",
            "Before this suffix, any combination of 'a's and 'b's can appear."
        ],
        regex=f"(a|b)*{s}",
        acc=[s, 'a'+s, 'b'+s, 'ab'+s, 'ba'+s],
        rej=['', alt, rej_s, 'a'+rej_s, 'b' if s=='a' else 'a']
    )

# 3. Contains (30)
for sub in seqs:
    rej = ['', 'a', 'b', 'aa', 'bb', 'ab', 'ba']
    if len(sub) == 1:
        alt = 'b' if sub == 'a' else 'a'
        rej = ['', alt, alt*2, alt*3]
    elif len(sub) == 2:
        rej = ['', 'a', 'b', sub[::-1]]
    
    add_entry(
        lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid w \\text{{ contains }} {sub} \\text{{ as a substring}}\\}}$",
        cat="substring",
        reasoning=[
            f"The string must contain the exact sequence '{sub}' somewhere.",
            "There can be any characters before and after this sequence."
        ],
        regex=f"(a|b)*{sub}(a|b)*",
        acc=[sub, 'a'+sub, sub+'b', 'b'+sub+'a', 'aa'+sub+'bb'],
        rej=list(set(rej))
    )

# 4. Length multiple (4)
for k in [2, 3, 4, 5]:
    acc = ['a'*k, 'b'*k, ('ab'*k)[:k], ('ba'*k)[:k], 'a'*(2*k)]
    rej = ['a'*(k-1), 'b'*(k+1), 'a', 'b'] if k > 1 else []
    if k == 1: continue
    add_entry(
        lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid |w| \\text{{ is a multiple of }} {k}\\}}$",
        cat="length multiple",
        reasoning=[
            f"The total number of characters must be divisible by {k}.",
            "We group any symbol into blocks of length k."
        ],
        regex=f"((a|b){{{k}}})*",
        acc=acc + [''],
        rej=list(set(rej))
    )

# 5. Exact count (8)
for char in ['a', 'b']:
    other = 'b' if char == 'a' else 'a'
    for k in [1, 2, 3, 4]:
        regex = (f"{other}*" + f"{char}{other}*" * k)
        acc = [char*k, other+char*k, char*k+other, other+char*k+other]
        rej = [char*(k-1), char*(k+1), other+char*(k-1), char*(k+1)+other]
        if k-1 == 0: rej.append('')
        add_entry(
            lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid w \\text{{ contains exactly }} {k} \\text{{ '{char}'s}}\\}}$",
            cat="exact count",
            reasoning=[
                f"The string must contain exactly {k} occurrences of '{char}'.",
                f"Between, before, and after these '{char}'s, there can be any number of '{other}'s."
            ],
            regex=regex,
            acc=acc,
            rej=list(set(rej))
        )

# 6. Starts and ends with same character (1)
add_entry(
    lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid w \\text{{ starts and ends with the same character}}\\}}$",
    cat="start and end same",
    reasoning=[
        "The string can be a single character, or start and end with 'a', or start and end with 'b'."
    ],
    regex="a(a|b)*a | b(a|b)*b | a | b",
    acc=['a', 'b', 'aa', 'bb', 'aba', 'bab', 'aabba'],
    rej=['', 'ab', 'ba', 'abb', 'baa', 'abab', 'baba']
)

# 7. Starts and ends with different character (1)
add_entry(
    lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid w \\text{{ starts and ends with different characters}}\\}}$",
    cat="start and end different",
    reasoning=[
        "The string must start with 'a' and end with 'b', or start with 'b' and end with 'a'."
    ],
    regex="a(a|b)*b | b(a|b)*a",
    acc=['ab', 'ba', 'aab', 'bba', 'abbb', 'baaa'],
    rej=['', 'a', 'b', 'aa', 'bb', 'aba', 'bab']
)

# 8. Parity (Even A, Even B) (1)
add_entry(
    lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid w \\text{{ has an even number of 'a's and an even number of 'b's}}\\}}$",
    cat="parity",
    reasoning=[
        "Any transition on 'a' toggles the 'a' parity, and 'b' toggles the 'b' parity.",
        "The regular expression represents closed loops from the start state to itself."
    ],
    regex="(aa | bb | (ab|ba)(aa|bb)*(ab|ba))*",
    acc=['', 'aa', 'bb', 'aabb', 'abab', 'bbaa'],
    rej=['a', 'b', 'ab', 'ba', 'aaa', 'bbb', 'aab']
)

# 9. No consecutive 'a's (1)
add_entry(
    lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid w \\text{{ does not contain 'aa' as a substring}}\\}}$",
    cat="forbidden substring",
    reasoning=[
        "An 'a' can only appear if it is immediately followed by a 'b', or if it is at the very end of the string.",
        "The string is made of 'b's and 'ab's, optionally ending in 'a'."
    ],
    regex="(b|ab)*(a|\\epsilon)",
    acc=['', 'b', 'a', 'ab', 'ba', 'bab', 'abab'],
    rej=['aa', 'baa', 'aab', 'baab', 'aaa']
)

# 10. Modulo count (1)
add_entry(
    lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid \\text{{the number of 'a's is a multiple of 3}}\\}}$",
    cat="modulo count",
    reasoning=[
        "The string has groups of exactly three 'a's, separated and surrounded by any number of 'b's."
    ],
    regex="b*(a b* a b* a b*)*",
    acc=['', 'b', 'bb', 'aaa', 'baaab', 'abaaba', 'aaaaaa'],
    rej=['a', 'aa', 'ba', 'ab', 'aaba', 'aaaa']
)

# 11. Alternating characters (1)
add_entry(
    lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid w \\text{{ alternates strictly between 'a' and 'b'}}\\}}$",
    cat="alternation",
    reasoning=[
        "The string cannot contain 'aa' or 'bb'. It must be 'abab...' or 'baba...'."
    ],
    regex="(ab)*a? | (ba)*b?",
    acc=['', 'a', 'b', 'ab', 'ba', 'aba', 'bab', 'abab'],
    rej=['aa', 'bb', 'aab', 'baa', 'abb', 'bba']
)

# 12. At least k counts (8)
for char in ['a', 'b']:
    other = 'b' if char == 'a' else 'a'
    for k in [1, 2, 3, 4]:
        regex = f"(a|b)*{char}" * k + "(a|b)*"
        acc = [char*k, other+char*k, char*k+other*2, (other+char)*k]
        rej = [char*(k-1), other*k, char*(k-1)+other*2] if k>1 else [other, other*2, '']
        if k==1: rej.append('')
        add_entry(
            lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid w \\text{{ contains at least }} {k} \\text{{ '{char}'s}}\\}}$",
            cat="at least count",
            reasoning=[f"The string must have {k} or more '{char}'s in total."],
            regex=regex,
            acc=acc,
            rej=list(set(rej))
        )

# 13. At most k counts (8)
for char in ['a', 'b']:
    other = 'b' if char == 'a' else 'a'
    for k in [0, 1, 2, 3]:
        opt = f"({char}{other}*|\\epsilon)"
        regex = f"{other}*" + opt * k
        acc = [char*i for i in range(k+1)] + [other*2+char*i for i in range(k+1)]
        rej = [char*(k+1), other+char*(k+1), char*(k+1)+other]
        add_entry(
            lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid w \\text{{ contains at most }} {k} \\text{{ '{char}'s}}\\}}$",
            cat="at most count",
            reasoning=[f"The string can have anywhere from 0 up to {k} '{char}'s."],
            regex=regex,
            acc=acc,
            rej=list(set(rej))
        )

# 14. Symbol at position k from start (10)
for char in ['a', 'b']:
    for k in [1, 2, 3, 4, 5]:
        other = 'b' if char == 'a' else 'a'
        prefix = "(a|b)" * (k-1)
        regex = f"{prefix}{char}(a|b)*"
        acc = [other*(k-1) + char, other*(k-1) + char + other*2, char*k]
        rej = [other*(k-1) + other, other*(k-1) + other + char*2]
        if k > 1: rej.append(other*(k-2))
        rej.append('')
        add_entry(
            lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid \\text{{the }} {k}\\text{{-th symbol from the start is }} '{char}'\\}}$",
            cat="position from start",
            reasoning=[f"The string must be at least {k} characters long, and the symbol at index {k} (1-based) is '{char}'."],
            regex=regex,
            acc=acc,
            rej=list(set(rej))
        )

# 15. Symbol at position k from end (10)
for char in ['a', 'b']:
    for k in [1, 2, 3, 4, 5]:
        other = 'b' if char == 'a' else 'a'
        suffix = "(a|b)" * (k-1)
        regex = f"(a|b)*{char}{suffix}"
        acc = [char + other*(k-1), other*2 + char + other*(k-1), char*k]
        rej = [other + other*(k-1), char*2 + other + other*(k-1)]
        if k > 1: rej.append(other*(k-2))
        rej.append('')
        add_entry(
            lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid \\text{{the }} {k}\\text{{-th symbol from the end is }} '{char}'\\}}$",
            cat="position from end",
            reasoning=[f"The string must be at least {k} characters long, and looking backwards, the {k}-th symbol is '{char}'."],
            regex=regex,
            acc=acc,
            rej=list(set(rej))
        )

# 16. Subsequence containment (8)
subsequences = ['aa', 'bb', 'ab', 'ba', 'aba', 'bab', 'aab', 'bba']
for seq in subsequences:
    regex = "(a|b)*" + "(a|b)*".join(list(seq)) + "(a|b)*"
    acc = [seq, seq[0] + 'a' + seq[1:] if len(seq)>1 else seq, 'b' + seq + 'a', "".join(c+c for c in seq)]
    rej_str = seq[:-1] if len(seq)>1 else ('b' if seq=='a' else 'a')
    inv_seq = "".join(['b' if c=='a' else 'a' for c in seq])
    rej = ['', rej_str, inv_seq, inv_seq + rej_str]
    if seq == 'aba': rej.extend(['ab', 'ba', 'bba', 'abb'])
    add_entry(
        lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid w \\text{{ contains }} {seq} \\text{{ as a subsequence}}\\}}$",
        cat="subsequence",
        reasoning=[f"The characters of '{seq}' must appear in the string in order, but they do not need to be consecutive."],
        regex=regex,
        acc=acc,
        rej=list(set(rej))
    )

# 17. Exact Length (6)
for k in [0, 1, 2, 3, 4, 5]:
    regex = "(a|b)" * k if k > 0 else "\\epsilon"
    acc = ['a'*k, 'b'*k, ('ab'*k)[:k]] if k > 0 else ['']
    rej = ['a'*(k+1), 'b'*(k+1), ('ba'*(k+1))[:k+1]]
    if k > 0: rej.append('a'*(k-1))
    add_entry(
        lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid |w| = {k}\\}}$",
        cat="exact length",
        reasoning=[f"The string must contain exactly {k} characters."],
        regex=regex,
        acc=list(set(acc)),
        rej=list(set(rej))
    )

# 18. Prefix AND Suffix (8)
combos = [('a', 'b'), ('b', 'a'), ('a', 'a'), ('b', 'b'), 
          ('aa', 'bb'), ('ab', 'ba'), ('ba', 'ab'), ('bb', 'aa')]
for p, s in combos:
    regex = f"{p}(a|b)*{s}"
    acc = [p+s, p+'a'+s, p+'b'+s, p+'ab'+s]
    rej_p = ('b' if p[0]=='a' else 'a') + p[1:]
    rej_s = s[:-1] + ('b' if s[-1]=='a' else 'a')
    rej = [rej_p + s, p + rej_s, rej_p + rej_s, '']
    add_entry(
        lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid w \\text{{ starts with }} {p} \\text{{ and ends with }} {s}\\}}$",
        cat="prefix and suffix",
        reasoning=[f"The string must start with '{p}' and end with '{s}'."],
        regex=regex,
        acc=acc,
        rej=list(set(rej))
    )
    
# 19. Even / Odd Length (2)
add_entry(
    lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid |w| \\text{{ is even}}\\}}$",
    cat="parity length",
    reasoning=["The string length must be a multiple of 2."],
    regex="((a|b)(a|b))*",
    acc=['', 'aa', 'ab', 'ba', 'bb', 'aaaa', 'abab'],
    rej=['a', 'b', 'aaa', 'aba', 'bab', 'aab']
)

add_entry(
    lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid |w| \\text{{ is odd}}\\}}$",
    cat="parity length",
    reasoning=["The string length must not be a multiple of 2."],
    regex="(a|b)((a|b)(a|b))*",
    acc=['a', 'b', 'aaa', 'aba', 'bab', 'aab', 'ababa'],
    rej=['', 'aa', 'ab', 'ba', 'bb', 'aaaa', 'abab']
)

# 20. Does not contain X (6)
absent_list = [
    ('a', 'b*'),
    ('b', 'a*'),
    ('aa', '(b|ab)*(a|\\epsilon)'),
    ('bb', '(a|ba)*(b|\\epsilon)'),
    ('ab', 'b*a*'),
    ('ba', 'a*b*')
]
for sub, regex in absent_list:
    acc = ['']
    rej = [sub, sub+'a', 'b'+sub]
    if sub == 'a': acc.extend(['b', 'bb', 'bbb'])
    elif sub == 'b': acc.extend(['a', 'aa', 'aaa'])
    elif sub == 'aa': acc.extend(['a', 'b', 'ab', 'ba', 'bab'])
    elif sub == 'bb': acc.extend(['a', 'b', 'ab', 'ba', 'aba'])
    elif sub == 'ab': acc.extend(['a', 'b', 'ba', 'bba', 'baa'])
    elif sub == 'ba': acc.extend(['a', 'b', 'ab', 'aab', 'abb'])
    
    add_entry(
        lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid w \\text{{ does not contain }} {sub} \\text{{ as a substring}}\\}}$",
        cat="absent substring",
        reasoning=[f"The sequence '{sub}' cannot appear anywhere in the string."],
        regex=regex,
        acc=acc,
        rej=list(set(rej))
    )

# 21. Specific character counts (modulo) (4)
parity_cases = [
    ('a', 'even', 'b*(ab*ab*)*', ['even parity of a']),
    ('a', 'odd', 'b*ab*(ab*ab*)*', ['odd parity of a']),
    ('b', 'even', 'a*(ba*ba*)*', ['even parity of b']),
    ('b', 'odd', 'a*ba*(ba*ba*)*', ['odd parity of b'])
]
for char, par, regex, reason in parity_cases:
    other = 'b' if char == 'a' else 'a'
    acc = [other, other*2] if par == 'even' else [char, other+char, char+other]
    acc.append('') if par == 'even' else None
    if par == 'even': acc.append(char*2)
    else: acc.append(char*3)
    
    rej = [char, other+char] if par == 'even' else [other, other*2, char*2]
    rej.append('') if par == 'odd' else None
    
    add_entry(
        lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid \\text{{the number of '{char}'s is }} {par}\\}}$",
        cat="character parity",
        reasoning=reason,
        regex=regex,
        acc=acc,
        rej=list(set(rej))
    )

# 22. Range Lengths (5)
ranges = [(1,3), (2,4), (3,5), (0,2), (2,5)]
for min_len, max_len in ranges:
    regex = "(a|b)" * min_len + "((a|b)|\\epsilon)" * (max_len - min_len)
    acc = ['a'*i for i in range(min_len, max_len+1)] + [('ab'*max_len)[:i] for i in range(min_len, max_len+1)]
    rej = ['a'*(min_len-1)] if min_len > 0 else []
    rej.extend(['a'*(max_len+1), 'b'*(max_len+1)])
    if min_len > 0: rej.append('')
    add_entry(
        lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid {min_len} \\le |w| \\le {max_len}\\}}$",
        cat="range length",
        reasoning=[f"The string length must be between {min_len} and {max_len} inclusive."],
        regex=regex,
        acc=list(set(acc)),
        rej=list(set(rej))
    )

# 23. Prefix OR Suffix (8)
for p, s in combos:
    regex = f"{p}(a|b)* | (a|b)*{s}"
    acc = [p, s, p+'a', 'b'+s, p+'ab'+s]
    rej_p = ('b' if p[0]=='a' else 'a') + p[1:]
    rej_s = s[:-1] + ('b' if s[-1]=='a' else 'a')
    rej = [rej_p + rej_s, rej_p + 'a' + rej_s, '']
    add_entry(
        lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid w \\text{{ starts with }} {p} \\text{{ or ends with }} {s}\\}}$",
        cat="prefix or suffix",
        reasoning=[f"The string must either start with '{p}' or end with '{s}'."],
        regex=regex,
        acc=acc,
        rej=list(set(rej))
    )

# 24. Conditional (4)
conds = [
    ('a', 'b', 'b(a|b)* | a(a|b)*b | \\epsilon'),
    ('b', 'a', 'a(a|b)* | b(a|b)*a | \\epsilon'),
    ('a', 'a', 'b(a|b)* | a(a|b)*a | a | \\epsilon'),
    ('b', 'b', 'a(a|b)* | b(a|b)*b | b | \\epsilon')
]
for start, end, regex in conds:
    other_start = 'b' if start == 'a' else 'a'
    other_end = 'b' if end == 'a' else 'a'
    acc = ['', other_start, other_start+'a', other_start+'b', start+end, start+'a'+end, start+'b'+end]
    if start == end: acc.append(start)
    rej = [start+other_end, start+'a'+other_end, start+'b'+other_end]
    if start != end: rej.append(start)
    
    add_entry(
        lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid \\text{{if }} w \\text{{ starts with }} '{start}', \\text{{ it must end with }} '{end}'\\}}$",
        cat="conditional logic",
        reasoning=[f"Strings not starting with '{start}' are freely accepted. If a string starts with '{start}', its last character must be '{end}'."],
        regex=regex,
        acc=list(set(acc)),
        rej=list(set(rej))
    )

# 25. Number of 'a's is a multiple of k (6)
for char in ['a', 'b']:
    for k in [3, 4, 5]:
        other = 'b' if char == 'a' else 'a'
        block = f"{char}{other}*"
        regex = f"{other}*({block * k})*"
        acc = ['', other, other*2, char*k, other+char*k, (char+other)*k]
        rej = [char*(k-1), char*(k+1), other+char*(k-1), char*(k+1)+other, char]
        add_entry(
            lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid \\text{{the number of '{char}'s is a multiple of }} {k}\\}}$",
            cat="modulo count",
            reasoning=[f"The '{char}' symbols must appear in groups of exactly {k}."],
            regex=regex,
            acc=acc,
            rej=list(set(rej))
        )

# 26. Second character is X, Second from last is Y (16)
for X in ['a', 'b']:
    for Y in ['a', 'b']:
        for prefix_len in [2, 3]:  # Let's do positional exact combinations
            # e.g., length >=4: (a|b) X (a|b)* Y (a|b)
            regex = f"(a|b){X}(a|b)*{Y}(a|b)"
            acc = [f"a{X}{Y}b", f"b{X}a{Y}a", f"a{X}bb{Y}b"]
            rej = [f"a{other}a{Y}b" if other!='X' else "b", 
                   f"a{X}b{other}a" if other!='Y' else "a", 
                   f"a{X}", f"{Y}b", '']
            add_entry(
                lang=f"$L = \\{{w \\in \\{{a,b\\}}^* \\mid \\text{{length }} \\ge 4 \\text{{ and 2nd char is }} '{X}', \\text{{ 2nd from last is }} '{Y}'\\}}$",
                cat="dual positional",
                reasoning=[f"String has at least 4 characters, index 2 is '{X}', and index |w|-1 is '{Y}'."],
                regex=regex,
                acc=acc,
                rej=list(set(rej))
            )

with open('dataset/dfa_nfa_dataset_200.json', 'w', encoding='utf-8') as f:
    json.dump(dataset, f, indent=2, ensure_ascii=False)

print(f"Generated {len(dataset)} examples.")
