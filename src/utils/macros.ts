// Proteina, hidratos y grasa de una comida, en gramos.
// Se guardan calculados al apuntar la comida: si luego cambia el alimento del catalogo, lo que Marta
// apunto no cambia. Las comidas antiguas y los alimentos sin macros no tienen estos valores (no se
// inventan ceros): se quedan sin el campo.
export type Macros = { protein?: number; carbs?: number; fat?: number };

// Los gramos de un macro (por 100 g de alimento) para una cantidad. Se redondea a una decima:
// media decima de gramo es mas precision de la que hace falta y evita decimales raros en la app.
export const gramsOf = (per100g: number | undefined, grams: number): number | undefined =>
    typeof per100g === 'number' ? Math.round((per100g * grams) / 10) / 10 : undefined;

// Los tres macros para una cantidad de alimento, sin los que el alimento no tenga.
export const macrosOf = (food: { proteinPer100g?: number; carbsPer100g?: number; fatPer100g?: number }, grams: number): Macros => ({
    protein: gramsOf(food.proteinPer100g, grams),
    carbs: gramsOf(food.carbsPer100g, grams),
    fat: gramsOf(food.fatPer100g, grams)
});

// Suma una lista de macros. Lo que no esta (comidas y alimentos antiguos) suma 0 y el total nunca es null.
export const sumMacros = (list: Macros[]): Required<Macros> => {
    const add = (key: keyof Macros) => Math.round(list.reduce((sum, macros) => sum + (typeof macros[key] === 'number' ? macros[key]! : 0), 0) * 10) / 10;

    return { protein: add('protein'), carbs: add('carbs'), fat: add('fat') };
};

// Los macros del dia con los nombres que salen en la respuesta de /users/me/meals
export const dayMacros = (list: Macros[]) => {
    const { protein, carbs, fat } = sumMacros(list);

    return { totalProtein: protein, totalCarbs: carbs, totalFat: fat };
};
