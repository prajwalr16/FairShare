from decimal import Decimal
from fractions import Fraction

import pytest

from app.services.split_calculator import (
    SplitInput,
    accumulate_rounding_surplus,
    calculate_splits,
    to_cents,
    validate_split,
)


def run(split_type: str, amount: str, values: list[str]):
    inputs = [SplitInput(str(index + 1), Decimal(value)) for index, value in enumerate(values)]
    calculated = calculate_splits(split_type, Decimal(amount), inputs)
    return calculated


def test_equal_handles_remainder_exactly():
    result = run('Equal', '100.00', ['0', '0', '0'])
    assert [item.amount for item in result] == [Decimal('33.33'), Decimal('33.33'), Decimal('33.34')]


@pytest.mark.parametrize(
    ('amount', 'count'),
    [
        ('100.00', 6),
        ('99.95', 7),
        ('100.00', 12),
        ('247.19', 9),
    ],
)
def test_equal_distributes_remainder_by_at_most_one_paisa_per_member(amount, count):
    result = run('Equal', amount, ['0'] * count)
    amounts = [item.amount for item in result]
    assert sum(amounts) == Decimal(amount)
    assert max(amounts) - min(amounts) <= Decimal('0.01')


def test_equal_cumulative_fairness_eliminates_drift_across_many_expenses():
    users = [f'u{i}' for i in range(6)]
    totals = {uid: 0 for uid in users}
    surpluses: dict[str, Fraction] = {}
    amounts = ['100.00', '99.95', '250.00', '412.75', '173.45', '89.10']

    for idx in range(60):
        amt = Decimal(amounts[idx % len(amounts)])
        inputs = [SplitInput(uid, Decimal('1')) for uid in users]
        calc = calculate_splits('Equal', amt, inputs, bias_scores=surpluses)
        pairs = []
        for item in calc:
            c = to_cents(item.amount)
            totals[item.user_id] += c
            pairs.append((item.user_id, c))
        accumulate_rounding_surplus(surpluses, to_cents(amt), pairs)

    max_diff_cents = max(totals.values()) - min(totals.values())
    assert max_diff_cents <= 1
    assert sum(totals.values()) == sum(
        to_cents(Decimal(amounts[idx % len(amounts)])) for idx in range(60)
    )


def test_percentage_rounding_reaches_exact_total():
    result = run('Percentage', '10.00', ['33.33', '33.33', '33.34'])
    assert sum(item.amount for item in result) == Decimal('10.00')
    assert [item.amount for item in result] == [Decimal('3.33'), Decimal('3.33'), Decimal('3.34')]


def test_shares_rounding_reaches_exact_total():
    result = run('Shares', '100.00', ['2', '1', '2'])
    assert sum(item.amount for item in result) == Decimal('100.00')
    assert [item.amount for item in result] == [Decimal('40.00'), Decimal('20.00'), Decimal('40.00')]


def test_exact_requires_exact_total():
    inputs = [SplitInput('1', Decimal('60')), SplitInput('2', Decimal('30'))]
    assert validate_split('Exact', Decimal('100'), inputs) == 'Exact amounts must add up to the expense total.'


@pytest.mark.parametrize(
    ('split_type', 'values', 'expected'),
    [
        ('Percentage', ['50', '49.99'], 'Percentages must add up to exactly 100%.'),
        ('Shares', ['2', '0'], 'Shares must be whole numbers greater than 0.'),
    ],
)
def test_invalid_split_values_are_rejected(split_type, values, expected):
    inputs = [SplitInput(str(index), Decimal(value)) for index, value in enumerate(values)]
    assert validate_split(split_type, Decimal('100'), inputs) == expected
