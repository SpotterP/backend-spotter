import Food from '../models/Food';
import { buildPageInfo, getSkip } from '../utils/pagination';
import { searchRegex } from '../utils/search';

// Devuelve una pagina de alimentos, por orden alfabetico. Si hay texto, solo los que lo llevan en el
// nombre (sin fijarse en mayusculas ni tildes).
export const listFoods = async ({ page, limit, search }: { page: number; limit: number; search?: string }) => {

    const filter = search ? { name: searchRegex(search) } : {};

    const [foods, total] = await Promise.all([
        Food.find(filter).sort({ name: 1 }).skip(getSkip(page, limit)).limit(limit),
        Food.countDocuments(filter)
    ]);

    return { foods, pagination: buildPageInfo(page, limit, total) };

};

export default { listFoods };
