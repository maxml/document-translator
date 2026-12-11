export const arrow = (): number => 1;
export const holder = {
  get getterFn(): number {
    return 1;
  },
  methodFn(): number {
    return 2;
  },
};
export class Klass {
  static staticFn(): number {
    return 3;
  }
  instanceFn(): number {
    return 4;
  }
  get accessorFn(): number {
    return 5;
  }
}
export function plain(): number {
  return 6;
}
/* istanbul ignore next */
export function ignoredFn(): number {
  return 7;
}
export function called(): number {
  return 1;
}
