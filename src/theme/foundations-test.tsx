import { fireEvent, render, screen } from '@testing-library/react-native';

import { MoneyButton } from '../features/money/money-ui';
import { NotesButton } from '../features/notes/notes-ui';
import { Action } from '../features/nutrition/nutrition-action';
import { PlannerAction } from '../features/planner/planner-calendar';
import { palettes } from './palette';

describe.each(Object.entries(palettes))('%s actions', (_, colors) => {
  function actions(primary: boolean, disabled: boolean, onPress: () => void) {
    const props = { colors, primary, disabled, onPress };
    return <>
      <PlannerAction {...props}>Plan</PlannerAction>
      <MoneyButton {...props}>Save</MoneyButton>
      <NotesButton {...props}>Write</NotesButton>
      <Action {...props} variant={primary ? 'button' : 'quiet'} label="Log" />
    </>;
  }

  test('primary actions share geometry and respond to touch', async () => {
    await render(actions(true, false, jest.fn()));
    for (const button of screen.getAllByRole('button')) {
      expect(button).toHaveStyle({ minHeight: 52, minWidth: 44, borderRadius: 12, backgroundColor: colors.text });
      await fireEvent(button, 'responderGrant', { persist: jest.fn(), nativeEvent: {} });
      expect(button).toHaveStyle({ opacity: 0.65 });
    }
  });

  test('quiet actions stay tappable in size and visibly disable while saving', async () => {
    const onPress = jest.fn();
    await render(actions(false, true, onPress));
    for (const button of screen.getAllByRole('button')) {
      expect(button).toHaveStyle({ minWidth: 44, minHeight: 44, opacity: 0.5 });
      expect(button).toBeDisabled();
      await fireEvent.press(button);
    }
    expect(onPress).not.toHaveBeenCalled();
  });
});
